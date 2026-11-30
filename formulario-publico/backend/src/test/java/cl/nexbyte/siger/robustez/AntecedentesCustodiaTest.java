package cl.nexbyte.siger.robustez;

import cl.nexbyte.siger.antecedentes.InvitacionesAntecedentes;
import cl.nexbyte.siger.custodia.*;
import cl.nexbyte.siger.formulario.*;
import cl.nexbyte.siger.multimedia.CicloVidaCustodia;
import java.nio.file.*;
import java.security.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Una entrega {@code ANT-1.0} recorre la misma custodia que 1.0/1.1: PULL con la versión pedida, ACK 1.0 del canal
 * público, garantía, respaldo verificado, retención, retiro de bytes y recibo mínimo. Bytes y firmantes sintéticos.
 */
class AntecedentesCustodiaTest {
    @TempDir Path temp;CicloVidaCustodiaTest t;KeyPair witness;GarantiasCustodiaJdbc proofs;CustodiaTransitoria app;
    InvitacionesAntecedentes inv;RecepcionFormularioJdbc reception;UUID ant,invitation,attachment;
    final Instant creada=Instant.parse("2026-10-24T11:00:00Z");
    @BeforeEach void setup()throws Exception{
        t=new CicloVidaCustodiaTest();t.temp=temp;t.setup();witness=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        t.f.db.sql.update("DELETE FROM custody_guarantee");t.f.db.sql.update("UPDATE transient_maintenance SET lease_id=NULL,lease_until_ms=0,last_ms=0,last_code='CERRADO'");
        t.f.db.sql.update("DELETE FROM invitacion_antecedentes");
        proofs=new GarantiasCustodiaJdbc(t.f.db,t.f.mapper,pub(),inst(),Map.of("witness",witness.getPublic()),t.clock);
        inv=new InvitacionesAntecedentes(t.f.db,t.f.mapper,Map.of(),t.f.clock);
        reception=new RecepcionFormularioJdbc(t.f.db,t.f.journeys,new AdjuntosFormulario(t.f.db,t.f.journeys,b->true,t.f.store),t.f.mapper,new ValidacionFormulario(new TerritorioFormulario(t.f.mapper)),
            "publico",t.publicKey.getPrivate(),pub(),inst(),t.f.clock,true);
    }
    @AfterEach void close()throws Exception{
        if(app!=null)app.close();
        if(t!=null&&t.f!=null&&t.f.db!=null){t.f.db.sql.update("DELETE FROM custody_guarantee");t.f.db.sql.update("DELETE FROM invitacion_antecedentes");t.close();}
    }
    Map<String,PublicKey> pub(){return Map.of("publico",t.publicKey.getPublic());}
    Map<String,PublicKey> inst(){return Map.of("institucion",t.institutional.getPublic());}
    UUID invitar(){
        var id=UUID.randomUUID();
        t.f.db.sql.update("INSERT INTO invitacion_antecedentes(public_id,estado,token_sha256,cuerpo_sha256,run_numero,run_dv,texto_solicitado,folio_siger,vence_en_ms,creada_ms,registrada_ms) VALUES(?,'VIGENTE',?,?,'11111111','1','Texto solicitado sintético','COMA-123',?,?,?)",
            id.toString(),InvitacionesAntecedentes.sha256(id.toString().replace("-","").substring(0,32)+"0123456789a"),"0".repeat(64),creada.plus(Duration.ofDays(17)).toEpochMilli(),creada.toEpochMilli(),creada.toEpochMilli());
        return id;
    }
    static EntregaAntecedentes.Identidad identidad(){
        return new EntregaAntecedentes.Identidad("11111111","1",EntregaAntecedentes.FUENTE,EntregaAntecedentes.NIVEL,Instant.parse("2026-10-24T11:50:00Z"),UUID.randomUUID());
    }
    /** Aporte con un adjunto por la carga multimedia del recorrido de antecedentes. */
    RecepcionFormularioJdbc.Estado aportar(UUID journey,UUID invitationId){
        return reception.recibirAntecedente(journey,t.f.session,"Texto aportado sintético",t.f.journeys.aviso(IdentificacionCiudadana.Tipo.ADULTO_DECLARADO),identidad(),
            (at,entrega)->inv.reservar(invitationId,"11111111","1",at,entrega));
    }
    UUID cargar()throws Exception{
        ant=t.f.journeys.iniciarAntecedente(t.f.session,"127.0.0.1");var ordinary=t.f.journey;t.f.journey=ant;
        try{var upload=t.f.upload(t.f.text());t.f.publish(upload.id());return upload.id();}finally{t.f.journey=ordinary;}
    }
    FirmaOperativa proof(UUID id)throws Exception{
        var r=t.f.db.sql.queryForMap("SELECT body,ack FROM citizen_submission WHERE id=?",id.toString());
        var c=GarantiaCustodia.contexto(r.get("body").toString(),r.get("ack").toString(),"COMPLETO",pub(),inst(),t.f.mapper);
        return FirmaOperativa.firmar(new GarantiaCustodia.Contenido(c,t.clock.instant(),t.clock.instant().plus(Duration.ofHours(24)),UUID.randomUUID()),GarantiaCustodia.DOMAIN,"witness",witness.getPrivate(),t.f.mapper);
    }

    @Test void entregaAnt10RecorreRetencionRetiroReciboMinimoGarantiaYRespaldo()throws Exception{
        attachment=cargar();invitation=invitar();
        var received=aportar(ant,invitation);assertEquals(ant,received.id());assertEquals("PENDIENTE_REGISTRO_SIGER",received.estado());
        // ANT-1.0 solo se entrega a quien la pide.
        assertTrue(reception.reclamarCompletas(5,Set.of("1.0","1.1")).isEmpty());assertTrue(reception.reclamar(5,Set.of("1.0","1.1")).isEmpty());
        assertEquals(400,assertThrows(FalloTecnico.class,()->reception.reclamar(1,Set.of("ANT-1.0"))).status);
        var lease=reception.reclamarCompletas(5,Set.of("1.0","1.1","ANT-1.0")).getFirst();
        var delivery=assertInstanceOf(EntregaAntecedentes.class,lease.entrega());
        String body=t.f.db.sql.queryForObject("SELECT body FROM citizen_submission WHERE id=?",String.class,ant.toString());
        assertEquals(body,t.f.mapper.writeValueAsString(delivery));assertTrue(t.f.mapper.writeValueAsString(lease).contains(body));
        assertEquals("ANT-1.0",delivery.version());assertEquals(invitation,delivery.comunicacion().invitacion());assertEquals(List.of(attachment),delivery.adjuntos().stream().map(AdjuntosFormulario.Descriptor::id).toList());
        assertEquals("11111111",delivery.comunicacion().identidad().runNumero());assertEquals("CLAVE_UNICA_USERINFO",delivery.comunicacion().identidad().fuente());
        assertFalse(body.contains("Texto solicitado"));assertFalse(body.contains("COMA-123"));
        var resource=reception.recursoReservado(ant,lease.reserva(),attachment);assertEquals(delivery.adjuntos().getFirst().sha256(),resource.sha256());
        var row=t.f.db.sql.queryForMap("SELECT * FROM invitacion_antecedentes WHERE public_id=?",invitation.toString());
        assertEquals("USADA",row.get("estado"));assertEquals(ant.toString(),row.get("entrega_id"));assertNull(row.get("run_numero"));assertNull(row.get("texto_solicitado"));
        // ACK: comprobante institucional 1.0 del canal público; el del canal NNA no corresponde.
        var nna=new ComprobanteInstitucional.Contenido("1.1","SIGER_DDN","COMUNICACION_REGISTRADA",ant,UUID.randomUUID(),1,"COM-1",t.f.clock.instant(),"FORMULARIO_WEB_NNA",delivery.sha256(),delivery.huellaProcedencia());
        assertEquals(409,assertThrows(FalloTecnico.class,()->reception.confirmar(ant,lease.reserva(),new RegistroInstitucional(nna,ComprobanteInstitucional.firmar(nna,"institucion",t.institutional.getPrivate(),t.f.mapper)))).status);
        var registered=new ComprobanteInstitucional.Contenido("1.0","SIGER_DDN","COMUNICACION_REGISTRADA",ant,UUID.randomUUID(),1,"COM-1",t.f.clock.instant(),"FORMULARIO_WEB_PUBLICO",delivery.sha256(),delivery.huellaProcedencia());
        var ack=new RegistroInstitucional(registered,ComprobanteInstitucional.firmar(registered,"institucion",t.institutional.getPrivate(),t.f.mapper));
        reception.confirmar(ant,lease.reserva(),ack);
        assertEquals("REGISTRADA_SIGER",reception.consultarAntecedente(ant,t.f.session).estado());
        t.communication=ant;t.attachment=attachment;t.signed=body;t.ackText=t.f.db.sql.queryForObject("SELECT ack FROM citizen_submission WHERE id=?",String.class,ant.toString());
        for(var root:List.of(t.institution,t.restored)){var dir=Files.createDirectory(root.resolve("objects").resolve(ant.toString()));Files.write(dir.resolve(attachment+".bin"),t.f.text());}
        t.f.media.close();
        // Garantía.
        var context=GarantiaCustodia.contexto(t.signed,t.ackText,"COMPLETO",pub(),inst(),t.f.mapper);
        assertEquals(ant,context.id());assertEquals(delivery.sha256(),context.contenido());assertEquals(registered.comunicacionId(),context.comunicacionId());
        // Respaldo de ingreso verificado.
        var backup=Files.createTempDirectory(Path.of("/dev/shm"),"respaldo-antecedentes-test-");
        try{
            var source=mock(JdbcTemplate.class);var d=delivery.adjuntos().getFirst();
            var meta=new HashMap<String,Object>();meta.put("body",t.signed);meta.put("receipt",t.ackText);meta.put("document_kind","FORMULARIO_COMPLETO");meta.put("comunicacion_id",registered.comunicacionId().toString());
            meta.put("numero",1L);meta.put("canal",registered.canalOrigen());meta.put("content_hash",registered.sha256());meta.put("provenance_hash",registered.huellaProcedencia());
            meta.put("registrada_ms",registered.registradaEn().toEpochMilli());meta.put("folio_prefix","COM");meta.put("folio_width",1);
            var document=new HashMap<String,Object>();document.put("id",UUID.randomUUID().toString());document.put("name",d.nombre());document.put("size_bytes",d.tamanio());document.put("sha256",d.sha256());
            document.put("media_type",d.tipo());document.put("attachment_id",d.id().toString());document.put("communication_id",registered.comunicacionId().toString());document.put("operation_id",ant.toString());
            document.put("storage_key",ant+"/"+d.id());document.put("origin","INGRESO_CIUDADANO");
            when(source.queryForList(anyString(),any(Object[].class))).thenAnswer(call->{String sql=call.getArgument(0);if(sql.contains("communication_registry"))return List.of(meta);if(sql.contains("institution_document"))return List.of(document);throw new AssertionError("Solo SELECT institucional esperado");});
            var issuer=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
            var signed=RespaldoIngresoVerificado.emitir(source,t.institution,backup,Files.createDirectory(temp.resolve("scratch")),ant,"COMPLETO",pub(),inst(),"issuer",issuer.getPrivate(),t.clock,t.f.mapper);
            var guarantee=GarantiaCustodia.validar(signed,Map.of("issuer",issuer.getPublic()),t.clock,t.f.mapper);
            assertEquals(ant,guarantee.contexto().id());assertEquals(delivery.sha256(),guarantee.contexto().contenido());
            assertArrayEquals(t.f.text(),Files.readAllBytes(backup.resolve("completo-"+ant).resolve("objects").resolve(ant.toString()).resolve(attachment+".bin")));
        }finally{try(var files=Files.walk(backup)){for(var p:files.sorted(Comparator.reverseOrder()).toList())Files.delete(p);}}
        // Retención, retiro de bytes y recibo mínimo.
        app=new CustodiaTransitoria(t.f.db,t.f.store,false,t.f.mapper,proofs,pub(),inst(),"publico",t.publicKey.getPrivate(),new byte[32],t.clock,new CicloVidaCustodia.Politica(true,Duration.ofHours(72),Duration.ofHours(48)));
        proofs.aceptar(proof(ant));app.ejecutar();
        assertEquals("VERIFICADA",t.f.db.sql.queryForObject("SELECT phase FROM custody_lifecycle WHERE submission_id=?",String.class,ant.toString()));
        t.due();proofs.aceptar(proof(ant));assertEquals(1,app.ejecutar().minimizadas());
        assertNull(t.f.db.sql.queryForObject("SELECT body FROM citizen_submission WHERE id=?",String.class,ant.toString()));
        assertEquals("MINIMIZADA",t.f.db.sql.queryForObject("SELECT phase FROM custody_lifecycle WHERE submission_id=?",String.class,ant.toString()));
        assertTrue(t.f.db.sql.queryForObject("SELECT bytes_retired FROM citizen_attachment WHERE id=?",Boolean.class,attachment.toString()));assertEquals(0,t.reserved());
        var receipt=ReciboMinimo.validar(t.f.db.sql.queryForObject("SELECT minimal_receipt FROM citizen_submission WHERE id=?",String.class,ant.toString()),ant,pub(),inst(),t.f.mapper);
        assertEquals(ant,receipt.recorridoId());assertEquals(List.of(attachment),receipt.archivos().stream().map(ReciboMinimo.Archivo::id).toList());assertEquals(delivery.custodia(),receipt.custodia());
        var receiptView=reception.consultarAntecedente(ant,t.f.session);assertEquals("REGISTRADA_SIGER",receiptView.estado());assertNull(receiptView.conTexto());
    }

    @Test void usadaSoloSiLaEntregaQuedaCustodiadaEnLaMismaTransaccion()throws Exception{
        attachment=cargar();invitation=invitar();
        // Una fila previa con el mismo identificador hace fallar el INSERT después de reservar: todo se revierte.
        t.f.db.sql.update("INSERT INTO citizen_submission(id,journey_id,owner_session,request_hash,body,state,created_ms,next_attempt_ms,document_version) VALUES(?,?,?,?,?,'CUARENTENA',?,?,'1.0')",
            ant.toString(),t.f.journey.toString(),"c".repeat(64),"0".repeat(64),"{}",0,0);
        assertEquals(409,assertThrows(FalloTecnico.class,()->aportar(ant,invitation)).status);
        var row=t.f.db.sql.queryForMap("SELECT * FROM invitacion_antecedentes WHERE public_id=?",invitation.toString());
        assertEquals("VIGENTE",row.get("estado"));assertEquals("11111111",row.get("run_numero"));assertNull(row.get("entrega_id"));
        assertEquals("BORRADOR",t.f.db.sql.queryForObject("SELECT state FROM citizen_journey WHERE id=?",String.class,ant.toString()));
    }

    @Test void vigenciaRunYTiposDeAdjuntoSeComprueban()throws Exception{
        attachment=cargar();invitation=invitar();
        // Creación posterior a recibidaEn (reloj del Formulario): no se admite.
        t.f.db.sql.update("UPDATE invitacion_antecedentes SET creada_ms=? WHERE public_id=?",t.f.clock.millis()+1,invitation.toString());
        assertEquals(409,assertThrows(FalloTecnico.class,()->aportar(ant,invitation)).status);
        t.f.db.sql.update("UPDATE invitacion_antecedentes SET creada_ms=?,vence_en_ms=? WHERE public_id=?",creada.toEpochMilli(),t.f.clock.millis()-1,invitation.toString());
        assertEquals(409,assertThrows(FalloTecnico.class,()->aportar(ant,invitation)).status);
        t.f.db.sql.update("UPDATE invitacion_antecedentes SET vence_en_ms=?,run_numero='22222222',run_dv='2' WHERE public_id=?",t.f.clock.millis(),invitation.toString());
        assertEquals(409,assertThrows(FalloTecnico.class,()->aportar(ant,invitation)).status);
        assertEquals(0,t.f.db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
        t.f.db.sql.update("UPDATE invitacion_antecedentes SET run_numero='11111111',run_dv='1' WHERE public_id=?",invitation.toString());
        assertEquals("PENDIENTE_REGISTRO_SIGER",aportar(ant,invitation).estado());
        // Un recorrido ordinario nunca recibe un aporte.
        assertEquals(404,assertThrows(FalloTecnico.class,()->reception.recibirAntecedente(t.f.journey,t.f.session,"x","ADULTO_TEST_1",identidad(),(at,e)->invitation)).status);
    }

    @Test void loteDeLaColaCompletaParaFormularios11SeSerializaIgualQueAntes()throws Exception{
        t.receive(false);
        var completas=reception.reclamarCompletas(1,Set.of("1.0","1.1","ANT-1.0"));assertTrue(completas.isEmpty(),"El fixture ya reservó la entrega 1.1");
        t.f.db.sql.update("UPDATE citizen_submission SET state='PENDIENTE',lease_until_ms=0,ack=NULL WHERE id=?",t.communication.toString());
        var lease=reception.reclamarCompletas(1,Set.of("1.0","1.1")).getFirst();
        var historic=new RecepcionFormularioJdbc.Reserva(lease.reserva(),lease.venceEn(),lease.intento(),(EntregaFormulario)lease.entrega());
        assertEquals(t.f.mapper.writeValueAsString(historic),t.f.mapper.writeValueAsString(lease));
        assertEquals(t.f.db.sql.queryForObject("SELECT body FROM citizen_submission WHERE id=?",String.class,t.communication.toString()),t.f.mapper.writeValueAsString(lease.entrega()));
    }
}
