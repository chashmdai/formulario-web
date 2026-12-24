package cl.nexbyte.siger.robustez;

import cl.nexbyte.siger.formulario.*;
import cl.nexbyte.siger.custodia.FirmaOperativa;
import cl.nexbyte.siger.custodia.ReciboMinimo;
import cl.nexbyte.siger.srcei.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;
import static cl.nexbyte.siger.formulario.IdentificacionCiudadana.*;
import static org.junit.jupiter.api.Assertions.*;

/** Exclusivamente identidades sintéticas, scanner controlado y firma institucional de prueba. */
class FormularioCompletoJdbcTest {
    @TempDir Path directory;
    BaseJdbc db;final JsonMapper mapper=JsonMapper.builder().build();
    final String session="a".repeat(64),other="b".repeat(64);
    final AtomicReference<Instant> now=new AtomicReference<>(Instant.parse("2026-10-23T12:00:00Z"));
    final Clock clock=new Clock(){public java.time.ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId z){return this;}public Instant instant(){return now.get();}};
    RecorridosJdbc journeys;AdjuntosFormulario files;RecepcionFormularioJdbc service;UUID journey;
    KeyPair signer,institution;boolean scanClean=true,scanAvailable=true;
    @BeforeEach void setup()throws Exception {
        db=TestDatabase.open(directory);signer=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();institution=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        journeys=new RecorridosJdbc(db,mapper,r->{throw new AssertionError("No consultar proveedor");},r->false,clock,new byte[32],"ADULTO_LAB_1","NNA_LAB_1");
        files=new AdjuntosFormulario(db,journeys,b->{if(!scanAvailable)throw new IOException("Scanner de prueba caído");return scanClean;});service=crear();
        var control=new ControlesOperacion(db);control.cambiar(control.estado().revision(),true,true,"NORMAL","PRUEBA_LOCAL");
        journey=journeys.iniciar(Tipo.NNA,false,"NNA_LAB_1",session,"127.0.0.1").id();
        journeys.identificar(journey,"presentador-nna",Rol.PRESENTADOR,null,null,session,"127.0.0.1",null);
        journeys.declarar(journey,"presentador-nna",Map.of("primerNombre","NOMBRE","primerApellido","APELLIDO","edad","12"),session);
    }
    RecepcionFormularioJdbc crear()throws Exception{return new RecepcionFormularioJdbc(db,journeys,files,mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),"publico",signer.getPrivate(),Map.of("publico",signer.getPublic()),Map.of("institucion",institution.getPublic()),clock,true);}
    @AfterEach void close(){if(db!=null){db.sql.update("DELETE FROM citizen_submission");db.sql.update("DELETE FROM citizen_attachment");db.sql.update("DELETE FROM citizen_identity_history");db.sql.update("DELETE FROM citizen_person");db.sql.update("DELETE FROM citizen_journey");db.sql.update("DELETE FROM citizen_abuse_bucket");db.close();}}
    DatosFormulario datos(){return datos(Map.of("nna-region","13","nna-primary-method","unsafe","nna-story","Relato sintético completo"),List.of());}
    DatosFormulario datos(Map<String,String> fields,List<UUID> attachments){return new DatosFormulario(fields,List.of(),List.of(),attachments);}
    AdjuntosFormulario.Archivo texto(String name,String text){return new AdjuntosFormulario.Archivo(name,text.getBytes(StandardCharsets.UTF_8));}
    RecepcionFormularioJdbc.Estado enviar(){return service.recibir(UUID.randomUUID(),journey,session,datos());}
    @Test void recorridoVencidoRechazaRecepcionAntesDeLeerIdentidadYRevalidacionNna() {
        now.set(now.get().plus(Duration.ofHours(4)));
        assertEquals(404,assertThrows(FalloTecnico.class,this::enviar).status);
        // La ausencia de identidad no cambia el rechazo: la vigencia se valida primero.
        db.sql.update("DELETE FROM citizen_person WHERE journey_id=?",journey.toString());
        assertEquals(404,assertThrows(FalloTecnico.class,this::enviar).status);
        assertEquals(404,assertThrows(FalloTecnico.class,()->journeys.persona(journey,"presentador-nna",session)).status);
        assertEquals(404,assertThrows(FalloTecnico.class,()->journeys.exigirVigenciaNna(journey,session)).status);
        assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
    }

    @Test void recepcionDurableSinSigerConservaPendienteYFirmaHastaImportarAck()throws Exception {
        var c=new ControlesOperacion(db,true,false);c.cambiar(c.estado().revision(),true,false,"NORMAL","PRUEBA_LOCAL");
        service=new RecepcionFormularioJdbc(db,journeys,files,mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),"publico",signer.getPrivate(),Map.of("publico",signer.getPublic()),Map.of(),clock,true);
        var id=UUID.randomUUID();var initial=service.recibir(id,journey,session,datos());
        assertEquals("PENDIENTE_REGISTRO_SIGER",initial.estado());assertNull(initial.registro());
        initial.custodia().verificar(Map.of("publico",signer.getPublic()),mapper);
        assertEquals(409,assertThrows(FalloTecnico.class,()->c.cambiar(c.estado().revision(),true,true,"NORMAL","PRUEBA_LOCAL")).status);
        assertEquals(503,assertThrows(FalloTecnico.class,()->service.reclamar(1)).status);
        service=new RecepcionFormularioJdbc(db,journeys,files,mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),"publico",signer.getPrivate(),Map.of("publico",signer.getPublic()),Map.of(),clock,true);
        assertEquals(initial,service.consultar(id,session));assertEquals(initial,service.recibir(id,journey,session,datos()));
        assertEquals(1,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission WHERE state='PENDIENTE' AND ack IS NULL",Integer.class));
        // Simula solamente en unidad la importación posterior de una clave ACK distinta.
        service=crear();var ready=new ControlesOperacion(db,true,true);ready.cambiar(ready.estado().revision(),true,true,"NORMAL","PRUEBA_LOCAL");
        var delivery=service.reclamar(1).getFirst();assertEquals(id,delivery.entrega().comunicacion().id());assertEquals(initial.custodia(),delivery.entrega().custodia());
        service.confirmar(id,delivery.reserva(),ack(delivery.entrega(),institution,"institucion"));
        assertEquals("REGISTRADA_SIGER",service.consultar(id,session).estado());
    }
    RegistroInstitucional ack(EntregaFormulario delivery,KeyPair pair,String kid){
        var c=delivery.comunicacion();var r=new ComprobanteInstitucional.Contenido("1.1","SIGER_DDN","COMUNICACION_REGISTRADA",c.id(),UUID.randomUUID(),1,"COM-1",now.get(),"FORMULARIO_WEB_NNA",delivery.sha256(),delivery.huellaProcedencia());
        return new RegistroInstitucional(r,ComprobanteInstitucional.firmar(r,kid,pair.getPrivate(),mapper));
    }
    @Test void custodiaConserva5000CaracteresYNoEntregaDatosPersonalesAlNavegador()throws Exception {
        var data=datos(Map.of("nna-region","13","nna-primary-method","unsafe","nna-story","x".repeat(5000)),List.of());var key=UUID.randomUUID();var state=service.recibir(key,journey,session,data);
        assertEquals("PENDIENTE_REGISTRO_SIGER",state.estado());assertNull(state.registro());assertNotNull(state.custodia());
        var json=mapper.writeValueAsString(state);assertFalse(json.contains("APELLIDO"));assertFalse(json.contains("x".repeat(100)));assertFalse(json.contains("COM-"));
        service=crear();assertEquals(state,service.consultar(key,session));assertEquals(state,service.recibir(key,journey,session,data));
        var reserved=service.reclamar(1).getFirst();assertEquals(5000,reserved.entrega().comunicacion().datos().campos().get("nna-story").length());
        assertFalse(reserved.entrega().comunicacion().aceptaCanalDigital());assertFalse(reserved.entrega().comunicacion().personas().getFirst().autenticada());
        reserved.entrega().validar(Map.of("publico",signer.getPublic()),mapper);assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM public_delivery",Integer.class));
    }
    @Test void claveNoSeReutilizaParaOtroContenidoSesionNiRecorrido(){
        var key=UUID.randomUUID();service.recibir(key,journey,session,datos());
        assertEquals(409,assertThrows(FalloTecnico.class,()->service.recibir(key,journey,other,datos())).status);
        var changed=new HashMap<>(datos().campos());changed.put("nna-story","Otro relato");
        assertEquals(409,assertThrows(FalloTecnico.class,()->service.recibir(key,journey,session,datos(changed,List.of()))).status);
        assertEquals(409,assertThrows(FalloTecnico.class,()->service.recibir(UUID.randomUUID(),journey,session,datos())).status);
        assertEquals(404,assertThrows(FalloTecnico.class,()->service.consultar(key,other)).status);
    }
    @Test void idempotenciaConcurrenteConfirmaUnaSolaCustodia()throws Exception {
        var key=UUID.randomUUID();var ready=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)){
            Callable<RecepcionFormularioJdbc.Estado> work=()->{ready.await();return service.recibir(key,journey,session,datos());};
            var first=pool.submit(work);var second=pool.submit(work);ready.countDown();assertEquals(first.get(10,TimeUnit.SECONDS),second.get(10,TimeUnit.SECONDS));
        }
        assertEquals(1,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
    }
    @Test void congelarImpideModificarIdentificacionAdjuntosYNuevoEnvio(){
        enviar();assertEquals("RECIBIDO",journeys.consultar(journey,session).estado());
        assertEquals(409,assertThrows(FalloTecnico.class,()->journeys.declarar(journey,"presentador-nna",Map.of("edad","13"),session)).status);
        assertEquals(409,assertThrows(FalloTecnico.class,()->journeys.reiniciarPersona(journey,"presentador-nna",session)).status);
        assertEquals(409,assertThrows(FalloTecnico.class,()->files.reemplazar(journey,session,List.of())).status);
    }
    @Test void nnaIndependienteMantieneRegionObligatoriaYComunaOpcional(){
        var fields=new HashMap<>(datos().campos());fields.remove("nna-region");
        assertThrows(IllegalArgumentException.class,()->service.recibir(UUID.randomUUID(),journey,session,datos(fields,List.of())));
        fields.put("nna-region","13");service.recibir(UUID.randomUUID(),journey,session,datos(fields,List.of()));
        assertEquals(fields,service.reclamar(1).getFirst().entrega().comunicacion().datos().campos());assertFalse(fields.containsKey("nna-commune"));
    }
    @Test void validacionCondicionalRechazaCamposInactivosYProcedenciasInyectadas(){
        for(var patch:List.of(Map.of("nna-region","00"),Map.of("nna-commune","COMUNA INVENTADA"),Map.of("nna-story","x".repeat(5001)),Map.of("nna-primary-email","oculto@example.test"),Map.of("autenticada","true"),Map.of("nna-secondary-method","email"),Map.of("nna-treatment-text","oculto"))){
            var fields=new HashMap<>(datos().campos());fields.putAll(patch);assertThrows(IllegalArgumentException.class,()->service.recibir(UUID.randomUUID(),journey,session,datos(fields,List.of())));
        }
        assertEquals("BORRADOR",journeys.consultar(journey,session).estado());assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
    }
    @Test void contactosPrimarioYSecundarioRespetanCanalesYValoresDelMockup(){
        var fields=new HashMap<>(datos().campos());fields.putAll(Map.of("nna-primary-method","social","nna-primary-network","Discord","nna-primary-handle","@sintetico","nna-safe","unsure","nna-treatment","noresponde","nna-extra-contact","true","nna-secondary-method","email","nna-secondary-email","sintetico@example.test"));
        service.recibir(UUID.randomUUID(),journey,session,datos(fields,List.of()));
        assertEquals(fields,service.reclamar(1).getFirst().entrega().comunicacion().datos().campos());
    }
    @Test void canalSinDatoNoEquivaleACorreoNiSeAceptaCelularInvalido(){
        var fields=new HashMap<>(datos().campos());fields.put("nna-primary-method","celular");fields.put("nna-primary-celular","123");
        assertThrows(IllegalArgumentException.class,()->service.recibir(UUID.randomUUID(),journey,session,datos(fields,List.of())));
        fields.put("nna-primary-celular","+56 9 1234 5678");service.recibir(UUID.randomUUID(),journey,session,datos(fields,List.of()));
    }
    @Test void caidaOContingenciaNoGeneraComprobanteYPermiteRepetirRecepcionConfirmada(){
        var control=new ControlesOperacion(db);control.cambiar(control.estado().revision(),false,false,"SOLO_CONSULTA","MANTENIMIENTO");
        var key=UUID.randomUUID();assertEquals(503,assertThrows(FalloTecnico.class,()->service.recibir(key,journey,session,datos())).status);
        assertEquals("BORRADOR",journeys.consultar(journey,session).estado());control.cambiar(control.estado().revision(),true,true,"NORMAL","REANUDACION");
        var receipt=service.recibir(key,journey,session,datos());control.cambiar(control.estado().revision(),false,false,"SOLO_CONSULTA","MANTENIMIENTO");assertEquals(receipt,service.recibir(key,journey,session,datos()));
    }
    @Test void recuperacionYRegistroSoloCambianEstadoConAckInstitucionalValido()throws Exception {
        var received=enviar();var reservation=service.reclamar(1).getFirst();var signed=ack(reservation.entrega(),institution,"institucion");
        var falseAck=ack(reservation.entrega(),signer,"publico");assertEquals(409,assertThrows(FalloTecnico.class,()->service.confirmar(received.id(),reservation.reserva(),falseAck)).status);
        service.confirmar(received.id(),UUID.randomUUID(),signed);service.confirmar(received.id(),reservation.reserva(),signed);
        var state=service.consultar(received.id(),session);assertEquals("REGISTRADA_SIGER",state.estado());assertEquals("COM-1",state.registro().registro().folio());assertEquals(0,service.reclamar(1).size());
        service=crear();assertEquals(state,service.consultar(received.id(),session));
    }
    RecepcionFormularioJdbc.Reserva prepararEstado(UUID id,String state){
        if(state.equals("PENDIENTE")){
            var delivery=mapper.readValue(db.sql.queryForObject(
                "SELECT body FROM citizen_submission WHERE id=?",String.class,id.toString()),EntregaFormulario.class);
            return new RecepcionFormularioJdbc.Reserva(UUID.randomUUID(),0,0,delivery);
        }
        var first=service.reclamar(1).getFirst();
        switch(state){
            case "PENDIENTE_REINTENTO" -> service.fallo(id,first.reserva(),"TRANSITORIO");
            case "RESERVADA" -> { }
            case "RESERVADA_VENCIDA" -> now.set(now.get().plusSeconds(301));
            case "RESERVADA_NUEVA" -> {
                now.set(now.get().plusSeconds(301));
                var next=service.reclamar(1).getFirst();
                assertNotEquals(first.reserva(),next.reserva());
            }
            case "CUARENTENA_LEASES" -> {
                for(int i=0;i<10;i++){
                    now.set(now.get().plusSeconds(301));
                    var next=service.reclamar(1);
                    assertEquals(i==9?0:1,next.size());
                }
            }
            case "CUARENTENA_FALLO" -> {
                var current=first;
                for(int i=1;i<=10;i++){
                    service.fallo(id,current.reserva(),"TRANSITORIO");
                    if(i<10){now.set(now.get().plusSeconds(301));current=service.reclamar(1).getFirst();}
                }
            }
            default -> throw new AssertionError("Estado de prueba desconocido");
        }
        return first;
    }
    @ParameterizedTest
    @ValueSource(strings={"PENDIENTE","PENDIENTE_REINTENTO","RESERVADA","RESERVADA_VENCIDA",
        "RESERVADA_NUEVA","CUARENTENA_LEASES","CUARENTENA_FALLO"})
    void ackValidoConfirmaSinDependerDelLeaseYConservaIdempotencia(String state){
        var received=enviar();var first=prepararEstado(received.id(),state);
        var signed=ack(first.entrega(),institution,"institucion");
        long confirmedAt=clock.millis();service.confirmar(received.id(),first.reserva(),signed);
        var saved=service.consultar(received.id(),session);
        assertEquals("REGISTRADA_SIGER",saved.estado());assertEquals(signed,saved.registro());
        assertEquals(signed.comprobante(),service.consultarResumen(received.id(),session).registro().comprobante());
        assertEquals("CONFIRMADA",db.sql.queryForObject(
            "SELECT state FROM citizen_submission WHERE id=?",String.class,received.id().toString()));
        assertEquals(confirmedAt,db.sql.queryForObject(
            "SELECT first_ack_ms FROM citizen_submission WHERE id=?",Long.class,received.id().toString()));
        String event=state.equals("RESERVADA")?"REGISTRO_SIGER_CONFIRMADO":"REGISTRO_SIGER_CONFIRMADO_TARDIO";
        assertEquals(1,db.sql.queryForObject(
            "SELECT COUNT(*) FROM operational_event WHERE aggregate_id=? AND code=?",
            Integer.class,received.id().toString(),event));
        now.set(now.get().plusSeconds(20));service.confirmar(received.id(),UUID.randomUUID(),signed);
        assertEquals(saved,service.consultar(received.id(),session));
        assertEquals(confirmedAt,db.sql.queryForObject(
            "SELECT first_ack_ms FROM citizen_submission WHERE id=?",Long.class,received.id().toString()));
        assertEquals(1,db.sql.queryForObject(
            "SELECT COUNT(*) FROM operational_event WHERE aggregate_id=? AND code LIKE 'REGISTRO_SIGER_CONFIRMADO%'",
            Integer.class,received.id().toString()));
        var different=ack(first.entrega(),institution,"institucion");
        assertEquals(409,assertThrows(FalloTecnico.class,
            ()->service.confirmar(received.id(),first.reserva(),different)).status);
        assertTrue(service.reclamar(1).isEmpty());
    }
    @ParameterizedTest
    @ValueSource(strings={"PENDIENTE","PENDIENTE_REINTENTO","RESERVADA","RESERVADA_VENCIDA",
        "RESERVADA_NUEVA","CUARENTENA_LEASES","CUARENTENA_FALLO"})
    void ackInvalidoONoLigadoSeRechazaEnTodosLosEstados(String state){
        var received=enviar();var first=prepararEstado(received.id(),state);
        var signed=ack(first.entrega(),institution,"institucion");var original=signed.registro();
        var invalid=new ArrayList<RegistroInstitucional>();
        invalid.add(new RegistroInstitucional(original,
            ComprobanteInstitucional.firmar(original,"institucion",signer.getPrivate(),mapper)));
        for(String field:List.of("id","sha256","procedencia","canal")){
            var changed=new ComprobanteInstitucional.Contenido(field.equals("canal")?"1.0":"1.1",
                original.emisor(),original.hecho(),field.equals("id")?UUID.randomUUID():original.operacionPublicaId(),
                original.comunicacionId(),original.numeroFolio(),original.folio(),original.registradaEn(),
                field.equals("canal")?"FORMULARIO_WEB_PUBLICO":original.canalOrigen(),
                field.equals("sha256")?"0".repeat(64):original.sha256(),
                field.equals("procedencia")?"0".repeat(64):original.huellaProcedencia());
            invalid.add(new RegistroInstitucional(changed,
                ComprobanteInstitucional.firmar(changed,"institucion",institution.getPrivate(),mapper)));
        }
        var before=db.sql.queryForMap("SELECT * FROM citizen_submission WHERE id=?",received.id().toString());
        for(var bad:invalid){
            assertEquals(409,assertThrows(FalloTecnico.class,
                ()->service.confirmar(received.id(),first.reserva(),bad)).status);
            assertEquals(before,db.sql.queryForMap("SELECT * FROM citizen_submission WHERE id=?",received.id().toString()));
        }
    }
    @Test void reciboMinimoRetiradoConservaIdempotenciaYRechazaAckDistintoYReposicion(){
        var received=enviar();var first=service.reclamar(1).getFirst();
        var signed=ack(first.entrega(),institution,"institucion");service.confirmar(received.id(),first.reserva(),signed);
        var minimo=new ReciboMinimo.Contenido(received.id(),journey,"COMPLETO",
            received.custodia(),signed,List.of());
        var firma=FirmaOperativa.firmar(minimo,ReciboMinimo.DOMAIN,
            "publico",signer.getPrivate(),mapper);
        // Estado durable posterior a la retirada; sin ejecutar mantenimiento ni un almacén de originales.
        db.sql.update("UPDATE citizen_submission SET content_retired=TRUE,body=NULL,minimal_receipt=? WHERE id=?",
            mapper.writeValueAsString(firma),received.id().toString());
        var before=db.sql.queryForMap("SELECT * FROM citizen_submission WHERE id=?",received.id().toString());
        service.confirmar(received.id(),UUID.randomUUID(),signed);
        assertEquals(signed,service.consultar(received.id(),session).registro());
        var different=ack(first.entrega(),institution,"institucion");
        assertEquals(409,assertThrows(FalloTecnico.class,
            ()->service.confirmar(received.id(),first.reserva(),different)).status);
        assertEquals(409,assertThrows(FalloTecnico.class,
            ()->service.reponer(received.id(),1,"RECEPTOR_RECUPERADO")).status);
        assertEquals(before,db.sql.queryForMap("SELECT * FROM citizen_submission WHERE id=?",received.id().toString()));
    }
    @Test void sinConfianzaInstitucionalNoAceptaAckAunqueLaFirmaSeaCorrecta()throws Exception {
        var received=enviar();var first=service.reclamar(1).getFirst();
        var signed=ack(first.entrega(),institution,"institucion");
        service=new RecepcionFormularioJdbc(db,journeys,files,mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),
            "publico",signer.getPrivate(),Map.of("publico",signer.getPublic()),Map.of(),clock,true);
        assertEquals(503,assertThrows(FalloTecnico.class,
            ()->service.confirmar(received.id(),first.reserva(),signed)).status);
        assertNull(service.consultar(received.id(),session).registro());
    }
    @Test void falloSigueExigiendoElLeaseDeLaReservaActual(){
        var received=enviar();var first=prepararEstado(received.id(),"RESERVADA_NUEVA");
        assertEquals(409,assertThrows(FalloTecnico.class,
            ()->service.fallo(received.id(),first.reserva(),"TRANSITORIO")).status);
        assertEquals(400,assertThrows(FalloTecnico.class,
            ()->service.fallo(received.id(),null,"TRANSITORIO")).status);
        assertEquals("RESERVADA",db.sql.queryForObject(
            "SELECT state FROM citizen_submission WHERE id=?",String.class,received.id().toString()));
    }
    @ParameterizedTest
    @ValueSource(strings={"CORRECCION_ADAPTADOR","RECEPTOR_RECUPERADO"})
    void reposicionConCasRevalidaCuerpoYRestableceLaCola(String reason){
        var received=enviar();var first=prepararEstado(received.id(),"CUARENTENA_FALLO");
        var original=db.sql.queryForMap("SELECT * FROM citizen_submission WHERE id=?",received.id().toString());
        assertEquals(10,((Number)original.get("attempts")).intValue());
        assertEquals(409,assertThrows(FalloTecnico.class,()->service.reponer(received.id(),9,reason)).status);
        assertEquals(original,db.sql.queryForMap("SELECT * FROM citizen_submission WHERE id=?",received.id().toString()));
        service.reponer(received.id(),10,reason);
        var row=db.sql.queryForMap("SELECT * FROM citizen_submission WHERE id=?",received.id().toString());
        assertEquals("PENDIENTE",row.get("state"));assertEquals(0,((Number)row.get("attempts")).intValue());
        assertNull(row.get("lease_id"));assertEquals(0L,((Number)row.get("lease_until_ms")).longValue());
        assertNull(row.get("ack"));assertNull(row.get("first_ack_ms"));assertNull(row.get("last_error"));
        assertEquals(clock.millis(),((Number)row.get("next_attempt_ms")).longValue());
        assertEquals(original.get("body"),row.get("body"));
        assertEquals(1,db.sql.queryForObject(
            "SELECT COUNT(*) FROM operational_event WHERE aggregate_id=? AND category='FORMULARIO_COMPLETO' AND code=?",
            Integer.class,received.id().toString(),"REINTENTO_"+reason));
        assertEquals(409,assertThrows(FalloTecnico.class,()->service.reponer(received.id(),10,reason)).status);
        var next=service.reclamar(1).getFirst();assertEquals(1,next.intento());
        assertEquals(first.entrega(),next.entrega());assertNotEquals(first.reserva(),next.reserva());
    }
    @Test void reposicionConcurrenteConElMismoCasSoloRegistraUnEvento()throws Exception {
        var received=enviar();prepararEstado(received.id(),"CUARENTENA_FALLO");var gate=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)){
            Callable<Integer> work=()->{
                gate.await();
                try{service.reponer(received.id(),10,"RECEPTOR_RECUPERADO");return 204;}
                catch(FalloTecnico conflict){return conflict.status;}
            };
            var first=pool.submit(work);var second=pool.submit(work);gate.countDown();
            assertEquals(Set.of(204,409),Set.of(first.get(10,TimeUnit.SECONDS),second.get(10,TimeUnit.SECONDS)));
        }
        assertEquals(1,db.sql.queryForObject(
            "SELECT COUNT(*) FROM operational_event WHERE aggregate_id=? AND code='REINTENTO_RECEPTOR_RECUPERADO'",
            Integer.class,received.id().toString()));
    }
    @Test void reposicionRechazaCuerpoAlteradoODeOtroIdSinMutarLaFila(){
        var received=enviar();var first=prepararEstado(received.id(),"CUARENTENA_FALLO");
        var c=first.entrega().comunicacion();
        var other=new EntregaFormulario.Contenido(c.version(),UUID.randomUUID(),c.recorridoId(),c.tipo(),c.recibidaEn(),
            c.avisoVersion(),c.aceptaCanalDigital(),c.datos(),c.personas(),c.adjuntos());
        var hash=CanonFormulario.huella("CONTENIDO",other,mapper);
        var proof=ComprobanteDigital.firmar(new ComprobanteDigital.Contenido("1.0",other.id(),other.recibidaEn(),
            "CUSTODIA_PUBLICA",hash,first.entrega().huellaProcedencia(),"FORMULARIO_PUBLICO_DDN",other.avisoVersion()),
            "publico",signer.getPrivate(),mapper);
        var wrongId=new EntregaFormulario(other,hash,first.entrega().huellaProcedencia(),proof);
        for(var body:List.of(mapper.writeValueAsString(first.entrega()).replace("Relato sintético completo","Alterado"),
                mapper.writeValueAsString(wrongId))){
            db.sql.update("UPDATE citizen_submission SET body=? WHERE id=?",body,received.id().toString());
            var before=db.sql.queryForMap("SELECT * FROM citizen_submission WHERE id=?",received.id().toString());
            assertEquals(409,assertThrows(FalloTecnico.class,
                ()->service.reponer(received.id(),10,"CORRECCION_ADAPTADOR")).status);
            assertEquals(before,db.sql.queryForMap("SELECT * FROM citizen_submission WHERE id=?",received.id().toString()));
        }
    }
    @Test void reposicionRechazaConfirmadaAckORetiradaInclusoSiElEstadoEsIncoherente(){
        var received=enviar();var first=prepararEstado(received.id(),"CUARENTENA_FALLO");
        var signed=ack(first.entrega(),institution,"institucion");service.confirmar(received.id(),first.reserva(),signed);
        assertEquals(409,assertThrows(FalloTecnico.class,
            ()->service.reponer(received.id(),10,"RECEPTOR_RECUPERADO")).status);
        db.sql.update("UPDATE citizen_submission SET state='CUARENTENA' WHERE id=?",received.id().toString());
        assertEquals(409,assertThrows(FalloTecnico.class,
            ()->service.reponer(received.id(),10,"RECEPTOR_RECUPERADO")).status);
        db.sql.update("UPDATE citizen_submission SET ack=NULL,content_retired=TRUE,body=NULL WHERE id=?",received.id().toString());
        assertEquals(409,assertThrows(FalloTecnico.class,
            ()->service.reponer(received.id(),10,"RECEPTOR_RECUPERADO")).status);
    }
    @Test void reposicionExigeIdExistenteCasNoNegativoYMotivoCerrado(){
        assertEquals(404,assertThrows(FalloTecnico.class,
            ()->service.reponer(UUID.randomUUID(),0,"RECEPTOR_RECUPERADO")).status);
        var received=enviar();
        assertEquals(400,assertThrows(FalloTecnico.class,
            ()->service.reponer(null,0,"RECEPTOR_RECUPERADO")).status);
        assertEquals(400,assertThrows(FalloTecnico.class,
            ()->service.reponer(received.id(),-1,"RECEPTOR_RECUPERADO")).status);
        for(String reason:Arrays.asList(null,"","OTRO")){
            assertEquals(400,assertThrows(FalloTecnico.class,()->service.reponer(received.id(),0,reason)).status);
        }
        assertEquals(409,assertThrows(FalloTecnico.class,
            ()->service.reponer(received.id(),0,"RECEPTOR_RECUPERADO")).status);
    }
    @Test void alteracionDeCuerpoProduceCuarentenaSinDevolverContenido(){
        var received=enviar();db.sql.update("UPDATE citizen_submission SET body=REPLACE(body,?,?) WHERE id=?","Relato sintético completo","Relato alterado",received.id().toString());
        assertEquals(503,assertThrows(FalloTecnico.class,()->service.consultar(received.id(),session)).status);
        assertTrue(service.reclamar(1).isEmpty());assertEquals("CUARENTENA",db.sql.queryForObject("SELECT state FROM citizen_submission WHERE id=?",String.class,received.id().toString()));
    }
    @Test void falloTransitorioRespetaEsperaYContratoInvalidoQuedaEnCuarentena(){
        var received=enviar();var r=service.reclamar(1).getFirst();service.fallo(received.id(),r.reserva(),"TRANSITORIO");service.fallo(received.id(),r.reserva(),"TRANSITORIO");
        assertTrue(service.reclamar(1).isEmpty());now.set(now.get().plusSeconds(3));var retry=service.reclamar(1).getFirst();service.fallo(received.id(),retry.reserva(),"CONTRATO_INVALIDO");assertTrue(service.reclamar(1).isEmpty());
    }
    /** SIGER sin base, sin disco o sin la clave instalada durante horas: al volver recibe todo sin intervención en el Formulario. */
    @Test void receptorCaidoPorHorasNoPoneEnCuarentenaYConservaElContratoDeIntentos(){
        var received=enviar();
        for(int i=0;i<40;i++){
            var r=service.reclamar(1).getFirst();assertTrue(r.intento()>=1&&r.intento()<=10,"SIGER rechaza un intento fuera de 1..10");
            service.fallo(received.id(),r.reserva(),"RECEPTOR_NO_DISPONIBLE");service.fallo(received.id(),r.reserva(),"RECEPTOR_NO_DISPONIBLE");
            assertTrue(service.reclamar(1).isEmpty(),"Respeta la espera");now.set(now.get().plusSeconds(301));
        }
        // Una reserva que además vence sin aviso (reinicio de SIGER) tampoco agota los intentos.
        assertEquals(1,service.reclamar(1).size());now.set(now.get().plusSeconds(301));
        var last=service.reclamar(1).getFirst();assertTrue(last.intento()<=10);
        service.confirmar(received.id(),last.reserva(),ack(last.entrega(),institution,"institucion"));
        assertEquals("REGISTRADA_SIGER",service.consultar(received.id(),session).estado());
    }
    @Test void entregaQueFallaRepetidamenteNoRetieneALasPosteriores(){
        var stuck=enviar();var r=service.reclamar(1).getFirst();service.fallo(stuck.id(),r.reserva(),"RECEPTOR_NO_DISPONIBLE");
        var later=journeys.iniciar(Tipo.NNA,false,"NNA_LAB_1",other,"192.0.2.77").id();
        journeys.identificar(later,"presentador-nna",Rol.PRESENTADOR,null,null,other,"192.0.2.77",null);
        journeys.declarar(later,"presentador-nna",Map.of("primerNombre","OTRA","primerApellido","PERSONA"),other);
        now.set(now.get().plusSeconds(1));var fresh=service.recibir(UUID.randomUUID(),later,other,datos());
        now.set(now.get().plusSeconds(301));
        assertEquals(fresh.id(),service.reclamar(1).getFirst().entrega().id());assertEquals(stuck.id(),service.reclamar(1).getFirst().entrega().id());
    }
    @Test void adjuntoRealSeRecuperaConIntegridadYSoloPropietarioOReservaActiva(){
        var list=files.reemplazar(journey,session,List.of(texto("respaldo.txt","Contenido sintético")));var file=list.getFirst();
        assertEquals("VALIDADO",file.estado());assertArrayEquals("Contenido sintético".getBytes(StandardCharsets.UTF_8),files.descargar(journey,file.id(),session).contenido());
        assertEquals(404,assertThrows(FalloTecnico.class,()->files.descargar(journey,file.id(),other)).status);
        var received=service.recibir(UUID.randomUUID(),journey,session,datos(datos().campos(),List.of(file.id())));var r=service.reclamar(1).getFirst();
        assertArrayEquals(files.descargar(journey,file.id(),session).contenido(),service.adjuntoReservado(received.id(),r.reserva(),file.id()).contenido());
        assertEquals(409,assertThrows(FalloTecnico.class,()->service.adjuntoReservado(received.id(),UUID.randomUUID(),file.id())).status);
        assertEquals(404,assertThrows(FalloTecnico.class,()->service.adjuntoReservado(received.id(),r.reserva(),UUID.randomUUID())).status);
        now.set(now.get().plusSeconds(301));assertEquals(409,assertThrows(FalloTecnico.class,()->service.adjuntoReservado(received.id(),r.reserva(),file.id())).status);
    }
    @Test void archivoInvalidoOInfectadoNoReemplazaLoteAnterior(){
        var original=files.reemplazar(journey,session,List.of(texto("original.txt","Original")));
        for(var f:List.of(texto("../fuera.txt","contenido"),texto("mal.exe","contenido"),texto("falso.pdf","contenido"),new AdjuntosFormulario.Archivo("vacio.txt",new byte[0]),new AdjuntosFormulario.Archivo("grande.txt",new byte[AdjuntosFormulario.MAX_FILE+1]))){assertThrows(IllegalArgumentException.class,()->files.reemplazar(journey,session,List.of(f)));assertEquals(original,files.listar(journey,session));}
        scanClean=false;assertThrows(IllegalArgumentException.class,()->files.reemplazar(journey,session,List.of(texto("malo.txt","contenido"))));assertEquals(original,files.listar(journey,session));
        scanAvailable=false;assertEquals(503,assertThrows(FalloTecnico.class,()->files.reemplazar(journey,session,List.of(texto("nuevo.txt","contenido")))).status);assertEquals(original,files.listar(journey,session));
    }
    @Test void alteracionDeBytesYAdjuntosNoSeleccionadosBloqueanCustodia(){
        var file=files.reemplazar(journey,session,List.of(texto("respaldo.txt","Original"))).getFirst();
        assertThrows(IllegalArgumentException.class,()->service.recibir(UUID.randomUUID(),journey,session,datos()));
        db.sql.update("UPDATE citizen_attachment SET content=? WHERE id=?","Alterado".getBytes(StandardCharsets.UTF_8),file.id().toString());
        assertEquals(503,assertThrows(FalloTecnico.class,()->service.recibir(UUID.randomUUID(),journey,session,datos(datos().campos(),List.of(file.id())))).status);
        assertEquals("BORRADOR",journeys.consultar(journey,session).estado());
    }
    @Test void zipConTravesiaOMacrosNoSeAdmiteYLimitesDeLoteSonReales()throws Exception {
        var output=new ByteArrayOutputStream();try(var zip=new java.util.zip.ZipOutputStream(output)){for(var name:List.of("[Content_Types].xml","word/document.xml","../escape.txt")){zip.putNextEntry(new java.util.zip.ZipEntry(name));zip.write("contenido".getBytes(StandardCharsets.UTF_8));zip.closeEntry();}}
        assertThrows(IllegalArgumentException.class,()->files.reemplazar(journey,session,List.of(new AdjuntosFormulario.Archivo("peligroso.docx",output.toByteArray()))));
        assertThrows(IllegalArgumentException.class,()->files.reemplazar(journey,session,Collections.nCopies(6,texto("duplicado.txt","texto"))));
        assertThrows(IllegalArgumentException.class,()->files.reemplazar(journey,session,Collections.nCopies(3,new AdjuntosFormulario.Archivo("mucho.txt",new byte[9*1024*1024]))));
    }
    @Test void nuevoDocLegacySeRechazaAunqueAntivirusNoLoMarqueYConservaLote(){
        var original=files.reemplazar(journey,session,List.of(texto("original.txt","Original")));
        byte[] ole=new byte[]{(byte)208,(byte)207,17,(byte)224,(byte)161,(byte)177,26,(byte)225,1,2,3};
        assertThrows(IllegalArgumentException.class,()->files.reemplazar(journey,session,List.of(new AdjuntosFormulario.Archivo("documento.doc",ole))));
        assertEquals(original,files.listar(journey,session));assertArrayEquals("Original".getBytes(StandardCharsets.UTF_8),files.descargar(journey,original.getFirst().id(),session).contenido());
    }
    @Test void nuevoDocxLegacyConActiveXSeRechazaAunqueAntivirusNoLoMarqueYConservaLote()throws Exception{
        var original=files.reemplazar(journey,session,List.of(texto("original.txt","Original")));var output=new ByteArrayOutputStream();
        try(var zip=new java.util.zip.ZipOutputStream(output)){for(var name:List.of("[Content_Types].xml","word/document.xml","word/activeX/activeX1.xml")){zip.putNextEntry(new java.util.zip.ZipEntry(name));zip.write("<contenido>SINTETICO</contenido>".getBytes(StandardCharsets.UTF_8));zip.closeEntry();}}
        assertThrows(IllegalArgumentException.class,()->files.reemplazar(journey,session,List.of(new AdjuntosFormulario.Archivo("documento.docx",output.toByteArray()))));assertEquals(original,files.listar(journey,session));
    }
    @Test void originalesOfficeHistoricosContinuanRecuperablesSinReescribirBytesNiHuellas()throws Exception{
        byte[] ole=new byte[]{(byte)208,(byte)207,17,(byte)224,(byte)161,(byte)177,26,(byte)225,1,2,3};String sha=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(ole));UUID attachment=UUID.randomUUID();
        db.sql.update("INSERT INTO citizen_attachment(id,journey_id,name,size_bytes,sha256,media_type,content) VALUES(?,?,?,?,?,?,?)",attachment.toString(),journey.toString(),"historico.doc",ole.length,sha,"application/msword",ole);
        assertArrayEquals(ole,files.descargar(journey,attachment,session).contenido());assertEquals(sha,files.listar(journey,session).getFirst().sha256());
        var out=new ByteArrayOutputStream();var resource=files.recursoInterno(journey,attachment);resource.copiar(out,0,resource.tamanio());assertArrayEquals(ole,out.toByteArray());assertEquals(sha,db.sql.queryForObject("SELECT sha256 FROM citizen_attachment WHERE id=?",String.class,attachment.toString()));
    }
    @Test void identidadIncompletaNoGeneraCustodiaNiFingeAutenticacion(){
        journeys.declarar(journey,"presentador-nna",Map.of("primerNombre",""),session);
        assertThrows(IllegalArgumentException.class,this::enviar);assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
    }
    @Test void canonicalizacionNoDependeDelOrdenDeMaps(){
        var first=new LinkedHashMap<String,Object>();first.put("b",Map.of("y",2,"x",1));first.put("a",List.of("NÑ",3));
        var second=new LinkedHashMap<String,Object>();second.put("a",List.of("NÑ",3));second.put("b",Map.of("x",1,"y",2));
        assertEquals(CanonFormulario.huella("PRUEBA",first,mapper),CanonFormulario.huella("PRUEBA",second,mapper));assertNotEquals(CanonFormulario.huella("PRUEBA",first,mapper),CanonFormulario.huella("OTRO",first,mapper));
    }
    @Test void personaRelacionadaNoImponeNombresObligatoriosQueElMockupDesconoce(){
        var person=IdentificacionCiudadana.crear("relacionado-1",Rol.ADULTO_RELACIONADO,null,null,null,clock);assertTrue(vista(person).camposObligatorios().isEmpty());assertFalse(completa(person));
    }
    @Test void respuestaRegistralParcialSeConservaSoloEnEntregaPrivadaYConSuProcedencia()throws Exception {
        var evidence=UUID.randomUUID();var registry=new ResultadoSrcei(ResultadoSrcei.Estado.PARCIAL,Map.of("nombres",new ResultadoSrcei.Atributo("NOMBRE REGISTRAL PRIVADO",null,"SRCEI","CONTRASTADO_EN_FUENTE",now.get(),evidence)),now.get(),evidence);
        var journeyService=new RecorridosJdbc(db,mapper,r->registry,r->true,clock,new byte[32],"ADULTO_LAB_1","NNA_LAB_1");
        var route=journeyService.iniciar(Tipo.NNA,false,"NNA_LAB_1",session,"127.0.0.1");
        var view=journeyService.identificar(route.id(),"presentador-nna",Rol.PRESENTADOR,"12345678","5",session,"127.0.0.1",null);
        assertFalse(mapper.writeValueAsString(view).contains("PRIVADO"));assertEquals(Set.of("primerApellido"),view.camposObligatorios());
        journeyService.declarar(route.id(),"presentador-nna",Map.of("primerApellido","DECLARADO"),session);
        var received=service.recibir(UUID.randomUUID(),route.id(),session,datos());assertFalse(mapper.writeValueAsString(received).contains("PRIVADO"));
        var p=service.reclamar(1).getFirst().entrega().comunicacion().personas().getFirst();assertFalse(p.autenticada());assertEquals(Fuente.SRCEI,p.atributos().get("nombres").fuente());assertEquals(evidence,p.atributos().get("nombres").evidencia());assertEquals(Fuente.DECLARACION_CIUDADANA,p.atributos().get("primerApellido").fuente());
    }
    private ResultadoSrcei registroConNacimiento(String birth){
        var evidence=UUID.randomUUID();
        return new ResultadoSrcei(ResultadoSrcei.Estado.COMPLETO,Map.of("runNumero",new ResultadoSrcei.Atributo("12345678",null,"SRCEI","CONTRASTADO_EN_FUENTE",now.get(),evidence),
            "runDv",new ResultadoSrcei.Atributo("5",null,"SRCEI","CONTRASTADO_EN_FUENTE",now.get(),evidence),"nombres",new ResultadoSrcei.Atributo("NOMBRE REGISTRAL PRIVADO",null,"SRCEI","CONTRASTADO_EN_FUENTE",now.get(),evidence),
            "primerApellido",new ResultadoSrcei.Atributo("APELLIDO REGISTRAL",null,"SRCEI","CONTRASTADO_EN_FUENTE",now.get(),evidence),
            "fechaNacimiento",new ResultadoSrcei.Atributo(birth,null,"SRCEI","CONTRASTADO_EN_FUENTE",now.get(),evidence)),now.get(),evidence);
    }
    @Test void cumpleanosAntesDeEnviarDerivaSinCustodiarNiDejarReintentar()throws Exception {
        // 2026-10-24 00:00 en Chile = 03:00 UTC. El recorrido se abre 3 horas antes, todavía con 17 años.
        now.set(Instant.parse("2026-10-24T00:00:00Z"));
        var journeyService=new RecorridosJdbc(db,mapper,r->registroConNacimiento("2008-10-24"),r->true,clock,new byte[32],"ADULTO_LAB_1","NNA_LAB_1");
        var receiver=new RecepcionFormularioJdbc(db,journeyService,new AdjuntosFormulario(db,journeyService,b->true),mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),"publico",signer.getPrivate(),Map.of("publico",signer.getPublic()),Map.of("institucion",institution.getPublic()),clock,true);
        var route=journeyService.iniciar(Tipo.NNA,false,"NNA_LAB_1",session,"127.0.0.1").id();
        assertEquals("REVISADO",journeyService.identificar(route,"presentador-nna",Rol.PRESENTADOR,"12345678","5",session,"127.0.0.1",null).estado());
        now.set(Instant.parse("2026-10-24T03:00:00Z"));var key=UUID.randomUUID();
        assertEquals(410,assertThrows(FalloTecnico.class,()->receiver.recibir(key,route,session,datos())).status);
        // Reintentar la misma clave, otra clave o manipular el recorrido invalidado nunca crea una comunicación.
        assertEquals(404,assertThrows(FalloTecnico.class,()->receiver.recibir(key,route,session,datos())).status);
        assertEquals(404,assertThrows(FalloTecnico.class,()->receiver.recibir(UUID.randomUUID(),route,session,datos())).status);
        assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission WHERE journey_id=?",Integer.class,route.toString()));
        assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_person WHERE journey_id=?",Integer.class,route.toString()));
        assertEquals("CANCELADO",db.sql.queryForObject("SELECT state FROM citizen_journey WHERE id=?",String.class,route.toString()));
    }
    @Test void reinicioAntesDelCumpleanosYEnvioSinRunTambienDeriva()throws Exception {
        now.set(Instant.parse("2026-10-24T00:00:00Z"));
        var journeyService=new RecorridosJdbc(db,mapper,r->registroConNacimiento("2008-10-24"),r->true,clock,new byte[32],"ADULTO_LAB_1","NNA_LAB_1");
        var receiver=new RecepcionFormularioJdbc(db,journeyService,new AdjuntosFormulario(db,journeyService,b->true),mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),"publico",signer.getPrivate(),Map.of("publico",signer.getPublic()),Map.of("institucion",institution.getPublic()),clock,true);
        var route=journeyService.iniciar(Tipo.NNA,false,"NNA_LAB_1",session,"127.0.0.1").id();
        journeyService.identificar(route,"presentador-nna",Rol.PRESENTADOR,"12345678","5",session,"127.0.0.1",null);journeyService.reiniciarPersona(route,"presentador-nna",session);
        journeyService.identificar(route,"presentador-nna",Rol.PRESENTADOR,null,null,session,"127.0.0.1",null);
        journeyService.declarar(route,"presentador-nna",Map.of("primerNombre","NOMBRE","primerApellido","APELLIDO"),session);
        now.set(Instant.parse("2026-10-24T03:00:00Z"));
        assertEquals(410,assertThrows(FalloTecnico.class,()->receiver.recibir(UUID.randomUUID(),route,session,datos())).status);
        assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission WHERE journey_id=?",Integer.class,route.toString()));
        assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_identity_history WHERE journey_id=?",Integer.class,route.toString()));
    }
    @Test void recorridoNnaDerivadoNoAdmiteAdjuntosNiEnvio()throws Exception {
        var journeyService=new RecorridosJdbc(db,mapper,r->registroConNacimiento("1999-12-31"),r->true,clock,new byte[32],"ADULTO_LAB_1","NNA_LAB_1");
        var attachments=new AdjuntosFormulario(db,journeyService,b->true);
        var receiver=new RecepcionFormularioJdbc(db,journeyService,attachments,mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),"publico",signer.getPrivate(),Map.of("publico",signer.getPublic()),Map.of("institucion",institution.getPublic()),clock,true);
        var route=journeyService.iniciar(Tipo.NNA,false,"NNA_LAB_1",session,"127.0.0.1").id();
        attachments.reemplazar(route,session,List.of(texto("previo.txt","Adjunto sintético del recorrido NNA")));
        assertEquals(410,assertThrows(FalloTecnico.class,()->journeyService.identificar(route,"presentador-nna",Rol.PRESENTADOR,"12345678","5",session,"127.0.0.1",null)).status);
        assertEquals(404,assertThrows(FalloTecnico.class,()->attachments.reemplazar(route,session,List.of(texto("nuevo.txt","Otro adjunto")))).status);
        assertEquals(404,assertThrows(FalloTecnico.class,()->attachments.listar(route,session)).status);
        assertEquals(404,assertThrows(FalloTecnico.class,()->receiver.recibir(UUID.randomUUID(),route,session,datos())).status);
        assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission WHERE journey_id=?",Integer.class,route.toString()));
    }
    @Test void firmaInstitucionalValidaConHuellasAjenasNoConstituyeAck(){
        var received=enviar();var r=service.reclamar(1).getFirst();
        var wrong=new ComprobanteInstitucional.Contenido("1.1","SIGER_DDN","COMUNICACION_REGISTRADA",received.id(),UUID.randomUUID(),1,"COM-1",now.get(),"FORMULARIO_WEB_NNA","0".repeat(64),r.entrega().huellaProcedencia());
        var ack=new RegistroInstitucional(wrong,ComprobanteInstitucional.firmar(wrong,"institucion",institution.getPrivate(),mapper));
        assertEquals(409,assertThrows(FalloTecnico.class,()->service.confirmar(received.id(),r.reserva(),ack)).status);assertNull(service.consultar(received.id(),session).registro());
    }
    @Test void contactosNnaSeCustodianCanonicosSinMutarSolicitudYConReintentoExacto()throws Exception {
        var fields=new HashMap<>(datos().campos());fields.putAll(Map.of("nna-primary-method","celular","nna-primary-celular","+56 9 1234 5678","nna-extra-contact","true","nna-secondary-method","email","nna-secondary-email","  Nombre+Alias@Sub.correo.algo  "));
        var raw=datos(fields,List.of());var id=UUID.randomUUID();var received=service.recibir(id,journey,session,raw);var body=db.sql.queryForObject("SELECT body FROM citizen_submission WHERE id=?",String.class,id.toString());
        service=crear();assertEquals(received,service.recibir(id,journey,session,raw));assertEquals(body,db.sql.queryForObject("SELECT body FROM citizen_submission WHERE id=?",String.class,id.toString()));
        var delivery=service.reclamar(1).getFirst().entrega();delivery.validar(Map.of("publico",signer.getPublic()),mapper);
        assertEquals("+56912345678",delivery.comunicacion().datos().campos().get("nna-primary-celular"));assertEquals("Nombre+Alias@Sub.correo.algo",delivery.comunicacion().datos().campos().get("nna-secondary-email"));
        assertEquals("+56 9 1234 5678",raw.campos().get("nna-primary-celular"));var changed=new HashMap<>(fields);changed.put("nna-primary-celular","+56912345678");assertEquals(409,assertThrows(FalloTecnico.class,()->service.recibir(id,journey,session,datos(changed,List.of()))).status);
    }
    @Test void custodiaHistoricaYReintentoNoSeNormalizanNiSeRevalidanConReglasNuevas(){
        var fields=new HashMap<>(datos().campos());fields.putAll(Map.of("nna-primary-method","celular","nna-primary-celular","+56 9 1234 5678","nna-extra-contact","true","nna-secondary-method","email","nna-secondary-email","antes..valido@correo.algo"));
        var raw=datos(fields,List.of());var id=UUID.randomUUID();var people=journeys.personasInternas(journey,session);
        var content=new EntregaFormulario.Contenido("1.0",id,journey,Tipo.NNA,clock.instant(),"NNA_LAB_1",false,raw,people,List.of());
        var hash=CanonFormulario.huella("CONTENIDO",content,mapper);var source=EntregaFormulario.procedencia(content,mapper);var proof=ComprobanteDigital.firmar(new ComprobanteDigital.Contenido("1.0",id,content.recibidaEn(),"CUSTODIA_PUBLICA",hash,source,"FORMULARIO_PUBLICO_DDN","NNA_LAB_1"),"publico",signer.getPrivate(),mapper);
        var delivery=new EntregaFormulario(content,hash,source,proof);String body=mapper.writeValueAsString(delivery);var requestHash=CanonFormulario.huella("SOLICITUD",List.of(journey,session,raw),mapper);
        db.sql.update("INSERT INTO citizen_submission(id,journey_id,owner_session,request_hash,body,state,created_ms,next_attempt_ms) VALUES(?,?,?,?,?,'PENDIENTE',?,?)",id.toString(),journey.toString(),session,requestHash,body,clock.millis(),clock.millis());db.sql.update("UPDATE citizen_journey SET state='RECIBIDO' WHERE id=?",journey.toString());
        assertFalse(ContactosFormulario.correoValido(fields.get("nna-secondary-email")));assertEquals(proof,service.consultar(id,session).custodia());assertEquals(proof,service.recibir(id,journey,session,raw).custodia());
        var recovered=service.reclamar(1).getFirst().entrega();assertEquals(raw,recovered.comunicacion().datos());assertEquals(proof,recovered.custodia());recovered.validar(Map.of("publico",signer.getPublic()),mapper);assertEquals(body,db.sql.queryForObject("SELECT body FROM citizen_submission WHERE id=?",String.class,id.toString()));
    }

}
