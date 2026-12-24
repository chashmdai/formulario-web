package cl.nexbyte.siger.formulario;

import cl.nexbyte.siger.robustez.*;
import java.security.*;
import java.time.*;
import java.util.*;
import org.springframework.dao.DuplicateKeyException;
import tools.jackson.databind.json.JsonMapper;
import static cl.nexbyte.siger.formulario.IdentificacionCiudadana.*;

/** Custodia atómica del formulario completo. El consumidor histórico no recibe un sobre truncado. */
public final class RecepcionFormularioJdbc {
    public record Estado(UUID id,String estado,ComprobanteDigital custodia,RegistroInstitucional registro){}
    public record Reserva(UUID reserva,long venceEn,int intento,EntregaFormulario entrega){}
    /** Elemento del lote de la cola completa; para 1.0/1.1 se serializa igual que {@link Reserva}. */
    public record ReservaCompleta(UUID reserva,long venceEn,int intento,DocumentoCompleto entrega){}
    /** Reserva de la invitación dentro de la transacción del aporte: valida vigencia y RUN, la marca USADA y devuelve su publicId. */
    public interface ReservaInvitacion {UUID reservar(Instant recibidaEn,UUID entrega);}
    public static final Set<String> VERSIONES=Set.of("1.0","1.1",EntregaAntecedentes.VERSION);
    private final BaseJdbc db;private final RecorridosJdbc recorridos;private final AdjuntosFormulario adjuntos;
    private final JsonMapper mapper;private final ValidacionFormulario validation;private final ControlesOperacion controles;
    private final String keyId;private final PrivateKey key;private final Map<String,PublicKey> trust,institutional;
    private java.util.function.BooleanSupplier admision=()->true;
    private boolean datosRegistralesPermitidos=true;
    public RecepcionFormularioJdbc permiteDatosRegistrales(boolean allowed){datosRegistralesPermitidos=allowed;return this;}
    public RecepcionFormularioJdbc admision(java.util.function.BooleanSupplier guard){this.admision=Objects.requireNonNull(guard);return this;}
    private final Clock clock;private final boolean enabled,adultos;
    public RecepcionFormularioJdbc(BaseJdbc db,RecorridosJdbc recorridos,AdjuntosFormulario adjuntos,JsonMapper mapper,ValidacionFormulario validation,
            String keyId,PrivateKey key,Map<String,PublicKey> trust,Map<String,PublicKey> institutional,Clock clock,boolean enabled){
        this(db,recorridos,adjuntos,mapper,validation,keyId,key,trust,institutional,clock,enabled,false);
    }
    public RecepcionFormularioJdbc(BaseJdbc db,RecorridosJdbc recorridos,AdjuntosFormulario adjuntos,JsonMapper mapper,ValidacionFormulario validation,
            String keyId,PrivateKey key,Map<String,PublicKey> trust,Map<String,PublicKey> institutional,Clock clock,boolean enabled,boolean adultos){
        this.db=db;this.recorridos=recorridos;this.adjuntos=adjuntos;this.mapper=mapper;this.validation=validation;this.controles=new ControlesOperacion(db);
        this.keyId=keyId;this.key=key;this.trust=Map.copyOf(trust);this.institutional=Map.copyOf(institutional);this.clock=clock;this.enabled=enabled;this.adultos=adultos;
        if(institutional.values().stream().anyMatch(trust.values()::contains))throw new IllegalArgumentException("Separar firmantes públicos e institucionales");
        ComprobanteDigital.firmar(new ComprobanteDigital.Contenido("1.0",UUID.randomUUID(),clock.instant(),"CUSTODIA_PUBLICA","0".repeat(64),"0".repeat(64),"FORMULARIO_PUBLICO_DDN","VERIFICACION"),keyId,key,mapper).verificar(trust,mapper);
    }
    public boolean disponible(){try{var c=controles.estado();return admision.getAsBoolean()&&enabled&&c.aceptarNuevos()&&c.contingencia().equals("NORMAL");}catch(org.springframework.dao.DataAccessException e){return false;}}
    public boolean multimediaDisponible(){return adjuntos.multimediaDisponible();}
    public boolean adultosDisponibles(){return adultos&&disponible();}
    public Estado recibir(UUID id,UUID journey,String session,DatosFormulario datos){
        if(id==null||journey==null||datos==null)throw new FalloTecnico(400);sesion(session);
        String hash=CanonFormulario.huella("SOLICITUD",List.of(journey,session,datos),mapper);
        var previous=previa(id,journey,session,hash);if(previous!=null)return previous;
        recorridos.exigirOrdinario(journey,session);
        // Un cumpleaños durante el recorrido deriva antes de custodiar: la recepción NNA exige edad registral menor de 18.
        recorridos.exigirVigenciaNna(journey,session);
        var verifiedFiles=adjuntos.prepararRecepcion(journey,session);
        try{return db.transaction(()->{
            var route=recorridos.bloquearBorrador(journey,session);
            // Otro hilo con la misma clave puede haber confirmado mientras esperábamos el lock del recorrido.
            var repeated=previa(id,journey,session,hash);if(repeated!=null)return repeated;
            var canonical=ContactosFormulario.normalizar(datos);
            if(!disponible())throw new FalloTecnico(503);
            if(route.tipo()!=Tipo.NNA&&!adultos)throw new FalloTecnico(503);
            var selected=new HashSet<String>();selected.add(route.tipo()==Tipo.NNA?"presentador-nna":"presentador-adulto");canonical.personas().forEach(p->selected.add(p.personaId()));
            var receivedAt=clock.instant();
            var people=recorridos.personasInternas(journey,session,selected);
            recorridos.rechazarAdultoRegistral(journey,route.tipo(),people);
            if (!datosRegistralesPermitidos && people.stream().anyMatch(p ->
                java.util.stream.Stream.concat(p.atributos().values().stream(),p.discrepancias().values().stream())
                    .anyMatch(v -> v.fuente()==Fuente.SRCEI))) throw new FalloTecnico(403);
            validation.validar(route.tipo(),canonical,people,receivedAt);
            var files=adjuntos.internos(journey);
            if(!new HashSet<>(canonical.adjuntos()).equals(new HashSet<>(files.stream().map(AdjuntosFormulario.Descriptor::id).toList())))throw new IllegalArgumentException("Adjuntos no corresponden al recorrido");
            if(!files.equals(verifiedFiles))throw new FalloTecnico(409);
            String documentVersion=adjuntos.multimedia(files)?"1.1":"1.0";
            var content=new EntregaFormulario.Contenido(documentVersion,id,journey,route.tipo(),receivedAt,route.avisoVersion(),route.aceptaCanal(),canonical,people,files);
            String bodyHash=CanonFormulario.huella("CONTENIDO",content,mapper),sourceHash=EntregaFormulario.procedencia(content,mapper);
            var proof=ComprobanteDigital.firmar(new ComprobanteDigital.Contenido("1.0",id,content.recibidaEn(),"CUSTODIA_PUBLICA",bodyHash,sourceHash,"FORMULARIO_PUBLICO_DDN",route.avisoVersion()),keyId,key,mapper);
            var delivery=new EntregaFormulario(content,bodyHash,sourceHash,proof);delivery.validar(trust,mapper);
            return custodiar(id,journey,session,hash,delivery);
        });}catch(DuplicateKeyException conflict){var winner=previa(id,journey,session,hash);if(winner==null)throw new FalloTecnico(409);return winner;}
        catch(FalloTecnico conflict){
            // Cumpleaños alcanzado mientras se esperaba el lock: la custodia se revirtió; se deriva en transacción propia.
            if(conflict.status==RecorridosJdbc.DERIVADO_ADULTO){recorridos.exigirVigenciaNna(journey,session);throw new FalloTecnico(409);}
            if(conflict.status==409){var winner=previa(id,journey,session,hash);if(winner!=null)return winner;}throw conflict;}
    }
    /**
     * Dentro de la transacción de recepción. Solo se confirma a la persona lo que la base devuelve idéntico: la huella firmada
     * cubre cada carácter y un documento alterado al guardarse no podría leerse, entregarse ni reponerse después.
     */
    private Estado custodiar(UUID id,UUID journey,String session,String hash,DocumentoCompleto delivery){
        String body=mapper.writeValueAsString(delivery);long now=clock.millis();
        db.sql.update("INSERT INTO citizen_submission(id,journey_id,owner_session,request_hash,body,state,created_ms,next_attempt_ms,document_version) VALUES(?,?,?,?,?,'PENDIENTE',?,?,?)",id.toString(),journey.toString(),session,hash,body,now,now,delivery.version());
        if(!body.equals(db.sql.queryForObject("SELECT body FROM citizen_submission WHERE id=?",String.class,id.toString())))throw new FalloTecnico(503);
        recorridos.recibida(journey,session);db.event("FORMULARIO_COMPLETO",id.toString(),"CUSTODIA_CONFIRMADA");
        return new Estado(id,"PENDIENTE_REGISTRO_SIGER",delivery.custodia(),null);
    }
    private Estado previa(UUID id,UUID journey,String session,String hash){
        var rows=db.sql.queryForList("SELECT * FROM citizen_submission WHERE id=?",id.toString());if(rows.isEmpty())return null;var row=rows.getFirst();
        if(!session.equals(row.get("owner_session"))||!journey.toString().equals(row.get("journey_id"))||!hash.equals(row.get("request_hash")))throw new FalloTecnico(409);
        return estado(id,row);
    }
    /** Comprobante en pantalla del aporte (sin PDF): solo identificadores, fecha, estado y cantidades. */
    public record ComprobanteAntecedente(UUID id,String estado,Instant recibidaEn,Integer adjuntos,Boolean conTexto){}
    /**
     * Aporte de antecedentes complementarios (contrato antecedentes-complementarios-v1.0, 3 y 4). En una sola transacción:
     * recorrido ANTECEDENTE bloqueado, invitación reservada por {@code invitacion} (vigente, RUN igual al esperado y
     * recibidaEn entre su creación y venceEn) y marcada USADA, documento ANT-1.0 sellado como 1.1 y custodiado.
     * El identificador de la operación es el del recorrido: una entrega por recorrido y una por invitación.
     */
    public Estado recibirAntecedente(UUID journey,String session,String texto,String aviso,EntregaAntecedentes.Identidad identidad,ReservaInvitacion invitacion){
        if(journey==null||identidad==null||invitacion==null||aviso==null||aviso.isBlank())throw new FalloTecnico(400);sesion(session);
        if(texto!=null&&!EntregaAntecedentes.textoValido(texto,EntregaAntecedentes.MAX_TEXTO))throw new FalloTecnico(400);
        if(!adjuntos.multimediaDisponible())throw new FalloTecnico(503);
        String hash=CanonFormulario.huella("SOLICITUD_ANTECEDENTE",Arrays.asList(journey,session,texto,aviso,identidad.runNumero(),identidad.runDv(),identidad.evidencia()),mapper);
        var previous=previaAntecedente(journey,session,hash);if(previous!=null)return previous;
        var verifiedFiles=adjuntos.prepararRecepcion(journey,session);
        try{return db.transaction(()->{
            recorridos.bloquearAntecedente(journey,session);
            var repeated=previaAntecedente(journey,session,hash);if(repeated!=null)return repeated;
            if(!disponible())throw new FalloTecnico(503);
            var files=adjuntos.internos(journey);
            if(!files.equals(verifiedFiles)||db.sql.queryForObject("SELECT COUNT(*) FROM citizen_attachment WHERE journey_id=? AND storage_kind<>'FILE'",Integer.class,journey.toString())!=0)throw new FalloTecnico(409);
            if((texto==null&&files.isEmpty())||files.size()>EntregaAntecedentes.MAX_ADJUNTOS)throw new FalloTecnico(400);
            var receivedAt=clock.instant();
            if(identidad.verificadaEn()==null||identidad.verificadaEn().isAfter(receivedAt))throw new FalloTecnico(401);
            var invitation=invitacion.reservar(receivedAt,journey);
            var content=new EntregaAntecedentes.Contenido(EntregaAntecedentes.VERSION,journey,invitation,receivedAt,aviso,identidad,texto,files);
            String bodyHash=EntregaAntecedentes.huellaContenido(content,mapper),sourceHash=EntregaAntecedentes.huellaProcedencia(content,mapper);
            var proof=ComprobanteDigital.firmar(new ComprobanteDigital.Contenido("1.0",journey,receivedAt,"CUSTODIA_PUBLICA",bodyHash,sourceHash,"FORMULARIO_PUBLICO_DDN",aviso),keyId,key,mapper);
            var delivery=new EntregaAntecedentes(content,bodyHash,sourceHash,proof);delivery.validar(trust,mapper);
            return custodiar(journey,journey,session,hash,delivery);
        });}catch(DuplicateKeyException conflict){var winner=previaAntecedente(journey,session,hash);if(winner==null)throw new FalloTecnico(409);return winner;}
        // Doble envío simultáneo: quien esperó el lock encuentra el recorrido ya RECIBIDO y debe obtener el mismo comprobante.
        catch(FalloTecnico conflict){if(conflict.status==409){var winner=previaAntecedente(journey,session,hash);if(winner!=null)return winner;}throw conflict;}
    }
    private Estado previaAntecedente(UUID journey,String session,String hash){
        var rows=db.sql.queryForList("SELECT * FROM citizen_submission WHERE journey_id=?",journey.toString());if(rows.isEmpty())return null;var row=rows.getFirst();
        if(!EntregaAntecedentes.VERSION.equals(row.get("document_version"))||!session.equals(row.get("owner_session"))||!hash.equals(row.get("request_hash")))throw new FalloTecnico(409);
        return estado(UUID.fromString(row.get("id").toString()),row);
    }
    /** Comprobante del aporte para su sesión propietaria; nunca devuelve el texto, el RUN ni nombres de archivos. */
    public ComprobanteAntecedente consultarAntecedente(UUID journey,String session){
        sesion(session);if(journey==null)throw new FalloTecnico(404);
        var rows=db.sql.queryForList("SELECT * FROM citizen_submission WHERE journey_id=? AND owner_session=? AND document_version='ANT-1.0'",journey.toString(),session);
        if(rows.isEmpty())throw new FalloTecnico(404);var row=rows.getFirst();var id=UUID.fromString(row.get("id").toString());
        var state=estado(id,row);
        try{var received=state.custodia().verificar(trust,mapper).recibidaEn();
            if(row.get("body")==null)return new ComprobanteAntecedente(id,state.estado(),received,null,null);
            var delivery=(EntregaAntecedentes)leer(row.get("body").toString(),id);
            return new ComprobanteAntecedente(id,state.estado(),received,delivery.adjuntos().size(),delivery.comunicacion().texto()!=null);
        }catch(FalloTecnico error){throw error;}catch(RuntimeException invalid){throw new FalloTecnico(503);}
    }
    public Estado consultar(UUID id,String session){
        sesion(session);var rows=db.sql.queryForList("SELECT * FROM citizen_submission WHERE id=? AND owner_session=? AND document_version<>'ANT-1.0'",id.toString(),session);
        if(rows.isEmpty())throw new FalloTecnico(404);return estado(id,rows.getFirst());
    }
    public Estado consultarRecorrido(UUID journey,String session){
        sesion(session);var rows=db.sql.queryForList("SELECT * FROM citizen_submission WHERE journey_id=? AND owner_session=? AND document_version<>'ANT-1.0'",journey.toString(),session);
        if(rows.isEmpty())throw new FalloTecnico(404);var row=rows.getFirst();return estado(UUID.fromString(row.get("id").toString()),row);
    }
    /**
     * Resumen legible del envío para su propietario. Se deriva del documento custodiado tras verificar huellas y firmas;
     * no crea copias. Tras la retirada solo queda el recibo mínimo validado.
     */
    public ResumenComunicacion consultarResumen(UUID id,String session){
        sesion(session);var rows=db.sql.queryForList("SELECT * FROM citizen_submission WHERE id=? AND owner_session=? AND document_version<>'ANT-1.0'",id.toString(),session);
        if(rows.isEmpty())throw new FalloTecnico(404);var row=rows.getFirst();
        // Una sola validación criptográfica por consulta: el estado y la proyección se derivan del mismo documento verificado.
        if(Boolean.TRUE.equals(row.get("content_retired"))){var c=minimo(id,row);return ResumenComunicacion.reducido(retirado(id,c),c);}
        if(!(leer(row.get("body").toString(),id) instanceof EntregaFormulario delivery))throw new FalloTecnico(404);
        try{return ResumenComunicacion.completo(estado(id,row,delivery),delivery);}
        catch(FalloTecnico error){throw error;}catch(RuntimeException invalid){throw new FalloTecnico(503);}
    }
    private static Estado retirado(UUID id,cl.nexbyte.siger.custodia.ReciboMinimo.Contenido c){return new Estado(id,"REGISTRADA_SIGER",c.custodia(),c.registro());}
    private cl.nexbyte.siger.custodia.ReciboMinimo.Contenido minimo(UUID id,Map<String,Object> row){
        try {var c=cl.nexbyte.siger.custodia.ReciboMinimo.validar(row.get("minimal_receipt").toString(),id,trust,institutional,mapper);
            if(!"COMPLETO".equals(c.cola())||!c.recorridoId().toString().equals(row.get("journey_id"))||!"CONFIRMADA".equals(row.get("state"))||!c.registro().equals(mapper.readValue(row.get("ack").toString(),RegistroInstitucional.class)))throw new IllegalArgumentException();
            return c;
        }catch(RuntimeException invalid){throw new FalloTecnico(503);}
    }
    private Estado estado(UUID id,Map<String,Object> row){
        if(Boolean.TRUE.equals(row.get("content_retired")))return retirado(id,minimo(id,row));
        return estado(id,row,leer(row.get("body").toString(),id));
    }
    private Estado estado(UUID id,Map<String,Object> row,DocumentoCompleto delivery){
        if(row.get("ack")==null)return new Estado(id,"PENDIENTE_REGISTRO_SIGER",delivery.custodia(),null);
        try{var ack=mapper.readValue(row.get("ack").toString(),RegistroInstitucional.class);delivery.validarRegistro(ack,institutional,mapper);
            if(!"CONFIRMADA".equals(row.get("state")))throw new FalloTecnico(503);return new Estado(id,"REGISTRADA_SIGER",delivery.custodia(),ack);
        }catch(RuntimeException error){throw new FalloTecnico(503);}
    }
    private DocumentoCompleto leer(String text,UUID id){
        try{var delivery=DocumentoCompleto.leer(text,mapper);delivery.validar(trust,mapper);if(!id.equals(delivery.id()))throw new FalloTecnico(503);return delivery;}
        catch(RuntimeException error){throw new FalloTecnico(503);}
    }
    public List<Reserva> reclamar(int limit){return reclamar(limit,Set.of("1.0"));}
    /** Solo 1.0/1.1, con el tipo histórico; la cola con {@code ANT-1.0} se reclama con {@link #reclamarCompletas}. */
    public List<Reserva> reclamar(int limit,Set<String> versions){
        if(versions==null||versions.isEmpty()||!Set.of("1.0","1.1").containsAll(versions))throw new FalloTecnico(400);
        return reclamarCompletas(limit,versions).stream().map(r->new Reserva(r.reserva(),r.venceEn(),r.intento(),(EntregaFormulario)r.entrega())).toList();
    }
    /**
     * {@code ANT-1.0} solo se entrega a quien la pide, aunque la función esté apagada (drenaje de lo pendiente). Primero lo que
     * tiene menos intentos y luego por antigüedad: una entrega que falla una y otra vez no retiene a las que esperan detrás.
     */
    public List<ReservaCompleta> reclamarCompletas(int limit,Set<String> versions){
        if(versions==null||versions.isEmpty()||!VERSIONES.containsAll(versions))throw new FalloTecnico(400);
        if(limit<1||limit>10)throw new FalloTecnico(400);var control=controles.estado();
        if(!enabled||institutional.isEmpty()||!control.recuperar()||!control.contingencia().equals("NORMAL"))throw new FalloTecnico(503);
        return db.transaction(()->{
            long now=clock.millis();var result=new ArrayList<ReservaCompleta>();
            var ids=db.sql.queryForList("SELECT id FROM citizen_submission WHERE ((state='PENDIENTE' AND next_attempt_ms<=?) OR (state='RESERVADA' AND lease_until_ms<=?)) AND ((document_version='1.0' AND ?=TRUE) OR (document_version='1.1' AND ?=TRUE) OR (document_version='ANT-1.0' AND ?=TRUE)) ORDER BY attempts,created_ms,id LIMIT ?",String.class,now,now,versions.contains("1.0"),versions.contains("1.1"),versions.contains(EntregaAntecedentes.VERSION),limit*4);
            for(var id:ids){var lease=UUID.randomUUID();
                if(db.sql.update("UPDATE citizen_submission SET state='RESERVADA',lease_id=?,lease_until_ms=?,attempts=attempts+1 WHERE id=? AND ((state='PENDIENTE' AND next_attempt_ms<=?) OR (state='RESERVADA' AND lease_until_ms<=?))",lease.toString(),now+300000L,id,now,now)!=1)continue;
                var row=db.sql.queryForMap("SELECT body,attempts FROM citizen_submission WHERE id=?",id);int attempts=((Number)row.get("attempts")).intValue();
                try{if(attempts>10)throw new FalloTecnico(503);var delivery=leer(row.get("body").toString(),UUID.fromString(id));
                    if(!versions.contains(delivery.version()))throw new FalloTecnico(503);
                    result.add(new ReservaCompleta(lease,now+300000L,attempts,delivery));db.event("FORMULARIO_COMPLETO",id,"RESERVADA");
                }catch(FalloTecnico corrupt){db.sql.update("UPDATE citizen_submission SET state='CUARENTENA',last_error='INTEGRIDAD_O_LIMITE' WHERE id=?",id);db.event("FORMULARIO_COMPLETO",id,"CUARENTENA");}
                if(result.size()==limit)break;
            }
            return List.copyOf(result);
        });
    }
    public AdjuntosFormulario.Archivo adjuntoReservado(UUID id,UUID lease,UUID file){
        var rows=db.sql.queryForList("SELECT body,state,lease_id,lease_until_ms FROM citizen_submission WHERE id=?",id.toString());
        if(rows.isEmpty())throw new FalloTecnico(404);var row=rows.getFirst();
        if(!"RESERVADA".equals(row.get("state"))||lease==null||!lease.toString().equals(row.get("lease_id"))||((Number)row.get("lease_until_ms")).longValue()<=clock.millis())throw new FalloTecnico(409);
        var delivery=leer(row.get("body").toString(),id);var d=delivery.adjuntos().stream().filter(f->f.id().equals(file)).findFirst().orElseThrow(()->new FalloTecnico(404));
        var bytes=adjuntos.contenido(delivery.recorridoId(),file);if(!AdjuntosFormulario.hash(bytes.contenido()).equals(d.sha256())||bytes.contenido().length!=d.tamanio()||!bytes.nombre().equals(d.nombre()))throw new FalloTecnico(503);return bytes;
    }
    public cl.nexbyte.siger.multimedia.RecursoPrivado recursoReservado(UUID id,UUID lease,UUID file){
        var rows=db.sql.queryForList("SELECT body,state,lease_id,lease_until_ms FROM citizen_submission WHERE id=?",id.toString());if(rows.isEmpty())throw new FalloTecnico(404);var row=rows.getFirst();
        if(!"RESERVADA".equals(row.get("state"))||lease==null||!lease.toString().equals(row.get("lease_id"))||((Number)row.get("lease_until_ms")).longValue()<=clock.millis())throw new FalloTecnico(409);
        var delivery=leer(row.get("body").toString(),id);var d=delivery.adjuntos().stream().filter(f->f.id().equals(file)).findFirst().orElseThrow(()->new FalloTecnico(404));var resource=adjuntos.recursoInterno(delivery.recorridoId(),file);
        if(resource.tamanio()!=d.tamanio()||!resource.sha256().equals(d.sha256())||!resource.nombre().equals(d.nombre()))throw new FalloTecnico(503);db.sql.update("INSERT INTO media_access(id,attachment_id,at_ms,principal_kind,principal_ref,representation,event_code) VALUES(?,?,?,'INTEGRACION',?,'ORIGINAL','LECTURA_SOLICITADA')",UUID.randomUUID().toString(),file.toString(),clock.millis(),cl.nexbyte.siger.multimedia.AuditoriaMedia.referencia(lease.toString()));return resource;
    }
    public void confirmar(UUID id,UUID lease,RegistroInstitucional ack){
        if(id==null||lease==null||ack==null)throw new FalloTecnico(400);
        if(institutional.isEmpty())throw new FalloTecnico(503);
        db.transaction(()->{
            var rows=db.sql.queryForList("SELECT * FROM citizen_submission WHERE id=? FOR UPDATE",id.toString());if(rows.isEmpty())throw new FalloTecnico(404);var row=rows.getFirst();
            if(Boolean.TRUE.equals(row.get("content_retired"))) {if(!estado(id,row).registro().equals(ack))throw new FalloTecnico(409);return null;}
            var delivery=leer(row.get("body").toString(),id);
            try{delivery.validarRegistro(ack,institutional,mapper);}catch(IllegalArgumentException invalid){throw new FalloTecnico(409);}
            if(row.get("ack")!=null){var previous=mapper.readValue(row.get("ack").toString(),RegistroInstitucional.class);delivery.validarRegistro(previous,institutional,mapper);if(!previous.equals(ack))throw new FalloTecnico(409);return null;}
            if(!Set.of("PENDIENTE","RESERVADA","CUARENTENA").contains(row.get("state")))throw new FalloTecnico(409);
            // El ACK firmado prueba un registro ya ocurrido; el lease no añade autenticidad a ese hecho.
            boolean vigente="RESERVADA".equals(row.get("state"))&&lease.toString().equals(row.get("lease_id"))
                &&((Number)row.get("lease_until_ms")).longValue()>clock.millis();
            db.sql.update("UPDATE citizen_submission SET state='CONFIRMADA',ack=?,first_ack_ms=COALESCE(first_ack_ms,?),"
                +"lease_until_ms=0,last_error=NULL WHERE id=?",mapper.writeValueAsString(ack),clock.millis(),id.toString());
            db.event("FORMULARIO_COMPLETO",id.toString(),vigente?"REGISTRO_SIGER_CONFIRMADO":"REGISTRO_SIGER_CONFIRMADO_TARDIO");
            return null;
        });
    }
    public void reponer(UUID id,int intentosEsperados,String motivo){
        if(id==null||intentosEsperados<0
                ||!Set.of("CORRECCION_ADAPTADOR","RECEPTOR_RECUPERADO").contains(motivo==null?"":motivo))throw new FalloTecnico(400);
        db.transaction(()->{
            var rows=db.sql.queryForList("SELECT state,attempts,body,ack,content_retired FROM citizen_submission WHERE id=? FOR UPDATE",
                id.toString());
            if(rows.isEmpty())throw new FalloTecnico(404);var row=rows.getFirst();
            if(!"CUARENTENA".equals(row.get("state"))||((Number)row.get("attempts")).intValue()!=intentosEsperados
                    ||row.get("ack")!=null||Boolean.TRUE.equals(row.get("content_retired")))throw new FalloTecnico(409);
            try{leer(row.get("body").toString(),id);}catch(RuntimeException invalid){throw new FalloTecnico(409);}
            db.sql.update("UPDATE citizen_submission SET state='PENDIENTE',attempts=0,next_attempt_ms=?,"
                +"lease_id=NULL,lease_until_ms=0,last_error=NULL WHERE id=?",clock.millis(),id.toString());
            db.event("FORMULARIO_COMPLETO",id.toString(),"REINTENTO_"+motivo);return null;
        });
    }
    public void fallo(UUID id,UUID lease,String code){
        if(lease==null||!Set.of("TRANSITORIO","CONTRATO_INVALIDO","RECEPTOR_NO_DISPONIBLE","CONFIRMACION_AMBIGUA").contains(code==null?"":code))throw new FalloTecnico(400);
        db.transaction(()->{
            var rows=db.sql.queryForList("SELECT state,lease_id,attempts,last_error FROM citizen_submission WHERE id=? FOR UPDATE",id.toString());if(rows.isEmpty())throw new FalloTecnico(404);var row=rows.getFirst();
            if(!lease.toString().equals(row.get("lease_id")))throw new FalloTecnico(409);
            if(!"RESERVADA".equals(row.get("state"))){if(code.equals(row.get("last_error")))return null;throw new FalloTecnico(409);}
            int n=((Number)row.get("attempts")).intValue();
            // RECEPTOR_NO_DISPONIBLE habla del receptor y no del documento: una caída larga de SIGER no agota los intentos ni deja
            // comunicaciones íntegras a la espera de una reposición manual. El tope deja margen a reservas que venzan sin aviso.
            boolean receptor=code.equals("RECEPTOR_NO_DISPONIBLE"),terminal=code.equals("CONTRATO_INVALIDO")||!receptor&&n>=10;
            db.sql.update("UPDATE citizen_submission SET state=?,last_error=?,next_attempt_ms=?,lease_until_ms=0,attempts=? WHERE id=?",terminal?"CUARENTENA":"PENDIENTE",code,clock.millis()+Math.min(300000L,1000L<<Math.min(n,9)),receptor?Math.min(n,8):n,id.toString());
            db.event("FORMULARIO_COMPLETO",id.toString(),terminal?"CUARENTENA":"REINTENTO_DIFERIDO");return null;
        });
    }
    private static void sesion(String s){if(s==null||!s.matches("[a-f0-9]{64}"))throw new FalloTecnico(401);}
}
