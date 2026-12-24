package cl.nexbyte.siger.robustez;

import cl.nexbyte.siger.antecedentes.*;
import cl.nexbyte.siger.formulario.*;
import cl.nexbyte.siger.identidad.*;
import cl.nexbyte.siger.multimedia.AlmacenPrivado;
import java.nio.file.*;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.*;
import org.springframework.boot.test.system.*;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.context.annotation.*;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Aporte del requirente (contrato antecedentes-complementarios-v1.0, 3; D60, D61 y D66). Identidad ClaveÚnica simulada
 * en la sesión de prueba, nunca el proveedor real; RUN exclusivamente sintéticos.
 */
@SpringBootTest(properties={"siger.claveunica.client-id=test","siger.claveunica.client-secret=test","publico.integracion.token=token-controlado-de-integracion-sintetico-2026"})
@AutoConfigureMockMvc(print=MockMvcPrint.NONE) @Import(AntecedentesAporteHttpTest.Fixture.class) @ExtendWith(OutputCaptureExtension.class)
class AntecedentesAporteHttpTest {
    static final String TEXTO_SOLICITADO="Copia sintética del certificado escolar solicitado.",FOLIO="COMA-123",AVISO="ADULTO_LAB_1";
    @Autowired MockMvc mvc;@Autowired BaseJdbc db;@Autowired JsonMapper mapper;
    @TestConfiguration static class Fixture {
        @Bean(destroyMethod="close") BaseJdbc antecedentesAporteDb()throws Exception{return TestDatabase.open(Files.createTempDirectory("antecedentes-aporte-"));}
        @Bean(destroyMethod="close") AlmacenPrivado antecedentesAlmacen()throws Exception{return new AlmacenPrivado(Files.createTempDirectory("antecedentes-almacen-").resolve("archivos"));}
        @Bean RecorridosJdbc journeys(BaseJdbc db,JsonMapper mapper){return new RecorridosJdbc(db,mapper,r->{throw new AssertionError("No usar red");},r->false,Clock.systemUTC(),new byte[32],AVISO,"NNA_LAB_1");}
        @Bean AdjuntosFormulario adjuntos(BaseJdbc db,RecorridosJdbc journeys,AlmacenPrivado store){return new AdjuntosFormulario(db,journeys,b->true,store);}
        @Bean RecepcionFormularioJdbc reception(BaseJdbc db,RecorridosJdbc journeys,AdjuntosFormulario files,JsonMapper mapper)throws Exception{
            var keys=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();var ack=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
            return new RecepcionFormularioJdbc(db,journeys,files,mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),"test",keys.getPrivate(),Map.of("test",keys.getPublic()),Map.of("institution-test",ack.getPublic()),Clock.systemUTC(),true);
        }
        @Bean InvitacionesAntecedentes invitaciones(BaseJdbc db,JsonMapper mapper){return new InvitacionesAntecedentes(db,mapper,Map.of(),Clock.systemUTC());}
    }
    String token;UUID invitation;
    @BeforeEach void before(){
        limpiar();var c=new ControlesOperacion(db);c.cambiar(c.estado().revision(),true,true,"NORMAL","PRUEBA_LOCAL");
        token=nuevoToken();invitation=invitar(token,Instant.now().plus(Duration.ofDays(17)));
    }
    @AfterEach void limpiar(){
        db.sql.update("DELETE FROM citizen_submission");db.sql.update("DELETE FROM citizen_attachment");db.sql.update("DELETE FROM citizen_person");
        db.sql.update("DELETE FROM citizen_journey");db.sql.update("DELETE FROM invitacion_antecedentes");db.sql.update("DELETE FROM citizen_abuse_bucket");
    }
    static String nuevoToken(){var b=new byte[32];new SecureRandom().nextBytes(b);return Base64.getUrlEncoder().withoutPadding().encodeToString(b);}
    UUID invitar(String token,Instant vence){
        var id=UUID.randomUUID();long now=System.currentTimeMillis();
        db.sql.update("INSERT INTO invitacion_antecedentes(public_id,estado,token_sha256,cuerpo_sha256,run_numero,run_dv,texto_solicitado,folio_siger,vence_en_ms,creada_ms,registrada_ms) VALUES(?,'VIGENTE',?,?,'11111111','1',?,?,?,?,?)",
            id.toString(),InvitacionesAntecedentes.sha256(token),"0".repeat(64),TEXTO_SOLICITADO,FOLIO,vence.toEpochMilli(),now-1000,now);
        return id;
    }
    static UsernamePasswordAuthenticationToken claveUnica(String numero,String dv){
        var identity=new IdentidadVerificada(numero+"-"+dv,"NOMBRE SINTETICO","APELLIDO SINTETICO",null,null,numero,dv);
        var auth=UsernamePasswordAuthenticationToken.authenticated(identity,null,List.of(new SimpleGrantedAuthority("ROLE_CIUDADANO")));
        // Un segundo antes: la evidencia nunca es posterior a la recepción aunque el reloj del entorno de prueba se ajuste.
        auth.setDetails(new EvidenciaAutenticacion(UUID.randomUUID(),Instant.now().minusSeconds(1),EvidenciaAutenticacion.de(identity).identidadHash()));return auth;
    }
    void canje(MockHttpSession session,String value)throws Exception{
        mvc.perform(post("/api/antecedentes/canje").secure(true).session(session).with(csrf()).contentType("application/json").content(mapper.writeValueAsString(Map.of("token",value))))
            .andExpect(status().isNoContent()).andExpect(content().string(""));
    }
    String estado(MockHttpSession session,UsernamePasswordAuthenticationToken auth)throws Exception{
        var request=get("/api/antecedentes/estado").secure(true).session(session);if(auth!=null)request.with(authentication(auth));
        return mvc.perform(request).andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")).andReturn().getResponse().getContentAsString();
    }
    org.springframework.test.web.servlet.ResultActions aporte(MockHttpSession session,UsernamePasswordAuthenticationToken auth,String texto)throws Exception{
        var body=new LinkedHashMap<String,Object>();body.put("texto",texto);body.put("avisoVersion",AVISO);
        return mvc.perform(post("/api/antecedentes/aporte").secure(true).session(session).with(csrf()).with(authentication(auth)).contentType("application/json").content(mapper.writeValueAsString(body)));
    }

    @Test void antesDeClaveUnicaCanjeYEstadoRespondenIgualParaCualquierToken()throws Exception{
        var valid=new MockHttpSession();var unknown=new MockHttpSession();var malformed=new MockHttpSession();
        canje(valid,token);canje(unknown,nuevoToken());canje(malformed,"no-es-un-token");
        var first=estado(valid,null);
        assertEquals(first,estado(unknown,null));assertEquals(first,estado(malformed,null));
        assertEquals(AntecedentesController.REQUIERE_CLAVEUNICA,mapper.readTree(first).path("estado").asString());
        assertFalse(first.contains(TEXTO_SOLICITADO));assertFalse(first.contains(FOLIO));
        assertEquals(AntecedentesController.SIN_ENLACE,mapper.readTree(estado(new MockHttpSession(),null)).path("estado").asString());
        assertEquals(invitation.toString(),valid.getAttribute(SesionAntecedentes.CANJE));
        for(var name:Collections.list(valid.getAttributeNames()))assertNotEquals(token,String.valueOf(valid.getAttribute(name)),"El token no queda en la sesión");
        mvc.perform(get("/api/antecedentes/canje").secure(true).session(valid).param("token",token)).andExpect(status().is4xxClientError());
    }

    @Test void textoSolicitadoYFolioSoloConClaveUnicaYRunIgual()throws Exception{
        var session=new MockHttpSession();canje(session,token);
        var other=estado(session,claveUnica("22222222","2"));
        assertEquals(AntecedentesController.NO_DISPONIBLE,mapper.readTree(other).path("estado").asString());assertFalse(other.contains(TEXTO_SOLICITADO));assertFalse(other.contains(FOLIO));
        var withoutProof=UsernamePasswordAuthenticationToken.authenticated(new IdentidadVerificada("11111111-1","N","A",null,null,"11111111","1"),null,List.of(new SimpleGrantedAuthority("ROLE_CIUDADANO")));
        var declared=estado(session,withoutProof);
        assertEquals(AntecedentesController.REQUIERE_CLAVEUNICA,mapper.readTree(declared).path("estado").asString());assertFalse(declared.contains(TEXTO_SOLICITADO));
        var ready=mapper.readTree(estado(session,claveUnica("11111111","1")));
        assertEquals(AntecedentesController.LISTA,ready.path("estado").asString());assertEquals(TEXTO_SOLICITADO,ready.path("textoSolicitado").asString());
        assertEquals(FOLIO,ready.path("folioSiger").asString());assertEquals(AVISO,ready.path("avisoVersion").asString());assertFalse(ready.path("recorrido").isNull());
        var unknown=new MockHttpSession();canje(unknown,nuevoToken());
        assertEquals(AntecedentesController.NO_DISPONIBLE,mapper.readTree(estado(unknown,claveUnica("11111111","1"))).path("estado").asString());
    }

    @Test void vencidaRevocadaOUsadaMuestranElMismoMensajeGenerico()throws Exception{
        var auth=claveUnica("11111111","1");var generic=new HashSet<String>();
        for(var change:List.of("UPDATE invitacion_antecedentes SET vence_en_ms=1 WHERE public_id=?","UPDATE invitacion_antecedentes SET estado='REVOCADA' WHERE public_id=?","UPDATE invitacion_antecedentes SET estado='USADA' WHERE public_id=?")){
            db.sql.update("DELETE FROM invitacion_antecedentes");token=nuevoToken();invitation=invitar(token,Instant.now().plus(Duration.ofDays(1)));db.sql.update(change,invitation.toString());
            var session=new MockHttpSession();canje(session,token);generic.add(estado(session,auth));
            aporte(session,auth,"Texto").andExpect(status().isConflict());
        }
        assertEquals(1,generic.size());assertEquals(AntecedentesController.NO_DISPONIBLE,mapper.readTree(generic.iterator().next()).path("estado").asString());
        assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
    }

    @Test void unaSolaEntregaPorInvitacionYReintentoIdempotente()throws Exception{
        var auth=claveUnica("11111111","1");var session=new MockHttpSession();canje(session,token);estado(session,auth);
        aporte(session,auth,null).andExpect(status().isBadRequest());
        var first=aporte(session,auth,"Adjunto el certificado (sintético).").andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("ENTREGADA"))
            .andExpect(jsonPath("$.comprobante.estado").value("PENDIENTE_REGISTRO_SIGER")).andExpect(jsonPath("$.comprobante.conTexto").value(true)).andExpect(jsonPath("$.comprobante.adjuntos").value(0))
            .andReturn().getResponse().getContentAsString();
        assertFalse(first.contains("sintético)."));assertFalse(first.contains("11111111"));
        assertEquals(first,aporte(session,auth,"Adjunto el certificado (sintético).").andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        aporte(session,auth,"Otro texto").andExpect(status().isConflict());
        var row=db.sql.queryForMap("SELECT * FROM invitacion_antecedentes WHERE public_id=?",invitation.toString());
        assertEquals("USADA",row.get("estado"));assertNull(row.get("run_numero"));assertNull(row.get("texto_solicitado"));assertNotNull(row.get("entrega_id"));
        var second=new MockHttpSession();canje(second,token);
        assertEquals(AntecedentesController.NO_DISPONIBLE,mapper.readTree(estado(second,auth)).path("estado").asString());
        aporte(second,auth,"Segundo envío").andExpect(status().isConflict());
        assertEquals(1,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission WHERE document_version='ANT-1.0'",Integer.class));
        assertEquals(AntecedentesController.ENTREGADA,mapper.readTree(estado(session,auth)).path("estado").asString());
    }

    @Test void carreraDeDosEnviosTieneUnSoloGanador()throws Exception{
        var auth=claveUnica("11111111","1");var a=new MockHttpSession();var b=new MockHttpSession();
        for(var s:List.of(a,b)){canje(s,token);assertEquals(AntecedentesController.LISTA,mapper.readTree(estado(s,auth)).path("estado").asString());}
        var gate=new CountDownLatch(1);var pool=Executors.newFixedThreadPool(2);
        try{
            var tasks=List.of(a,b).stream().map(s->pool.submit(()->{gate.await();return aporte(s,auth,"Envío simultáneo").andReturn().getResponse().getStatus();})).toList();
            gate.countDown();var statuses=new ArrayList<Integer>();for(var t:tasks)statuses.add(t.get(30,TimeUnit.SECONDS));Collections.sort(statuses);
            assertEquals(List.of(200,409),statuses);
        }finally{pool.shutdownNow();}
        assertEquals(1,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
        assertEquals("USADA",db.sql.queryForObject("SELECT estado FROM invitacion_antecedentes WHERE public_id=?",String.class,invitation.toString()));
    }

    /** Doble clic o reintento de red mientras el primero sigue en curso: mismo comprobante para ambos, nunca un conflicto. */
    @RepeatedTest(5) void dobleEnvioSimultaneoDeLaMismaSesionDevuelveElMismoComprobante()throws Exception{
        var auth=claveUnica("11111111","1");var session=new MockHttpSession();canje(session,token);estado(session,auth);
        int n=4;var gate=new CyclicBarrier(n);var bodies=new HashSet<String>();
        try(var pool=Executors.newFixedThreadPool(n)){
            var tasks=new ArrayList<Future<String>>();
            for(int i=0;i<n;i++)tasks.add(pool.submit(()->{gate.await();return aporte(session,auth,"Envío repetido").andExpect(status().isOk()).andReturn().getResponse().getContentAsString();}));
            for(var t:tasks)bodies.add(t.get(30,TimeUnit.SECONDS));
        }
        assertEquals(1,bodies.size());assertTrue(bodies.iterator().next().contains("ENTREGADA"));
        assertEquals(1,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
        aporte(session,auth,"Otro texto").andExpect(status().isConflict());
    }

    @Test void recorridoDeAntecedentesNoAbreLasRutasOrdinarias()throws Exception{
        var auth=claveUnica("11111111","1");var session=new MockHttpSession();canje(session,token);
        var journey=mapper.readTree(estado(session,auth)).path("recorrido").asString();var path="/api/formulario/recorridos/"+journey;
        mvc.perform(get(path+"/adjuntos").secure(true).session(session)).andExpect(status().isOk());
        mvc.perform(get(path+"/personas/presentador-adulto").secure(true).session(session)).andExpect(status().isNotFound());
        mvc.perform(post(path+"/personas/presentador-adulto/identificacion").secure(true).session(session).with(csrf()).with(authentication(auth)).contentType("application/json").content("{\"rol\":\"PRESENTADOR\"}")).andExpect(status().isNotFound());
        mvc.perform(post(path+"/personas/presentador-adulto/declaracion").secure(true).session(session).with(csrf()).contentType("application/json").content("{\"atributos\":{\"primerNombre\":\"X\"}}")).andExpect(status().isNotFound());
        mvc.perform(delete(path+"/personas/presentador-adulto/identificacion").secure(true).session(session).with(csrf())).andExpect(status().isNotFound());
        mvc.perform(post(path+"/identificacion-extranjera").secure(true).session(session).with(csrf())).andExpect(status().isNotFound());
        var datos=mapper.writeValueAsString(new DatosFormulario(Map.of("adult-story","Relato"),List.of(),List.of(),List.of()));
        mvc.perform(post(path+"/comunicaciones").secure(true).session(session).with(csrf()).header("Idempotency-Key",UUID.randomUUID()).contentType("application/json").content(datos)).andExpect(status().isNotFound());
        mvc.perform(delete(path).secure(true).session(session).with(csrf())).andExpect(status().isNotFound());
        aporte(session,auth,"Antecedente aportado.").andExpect(status().isOk());
        mvc.perform(get(path+"/comunicacion").secure(true).session(session)).andExpect(status().isNotFound());
        mvc.perform(get("/api/formulario/comunicaciones/"+journey).secure(true).session(session)).andExpect(status().isNotFound());
        mvc.perform(get("/api/formulario/comunicaciones/"+journey+"/resumen").secure(true).session(session)).andExpect(status().isNotFound());
        assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_person WHERE journey_id=?",Integer.class,journey));
    }

    @Test void aporteExigeClaveUnicaCsrfHttpsYElAvisoVigente()throws Exception{
        var auth=claveUnica("11111111","1");var session=new MockHttpSession();canje(session,token);estado(session,auth);
        var anonymous=new MockHttpSession();canje(anonymous,token);
        mvc.perform(post("/api/antecedentes/aporte").secure(true).session(anonymous).with(csrf()).contentType("application/json").content("{\"texto\":\"x\",\"avisoVersion\":\""+AVISO+"\"}")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/antecedentes/aporte").secure(true).session(session).with(authentication(auth)).contentType("application/json").content("{\"texto\":\"x\",\"avisoVersion\":\""+AVISO+"\"}")).andExpect(status().isForbidden());
        mvc.perform(post("/api/antecedentes/aporte").session(session).with(csrf()).with(authentication(auth)).contentType("application/json").content("{\"texto\":\"x\",\"avisoVersion\":\""+AVISO+"\"}")).andExpect(status().isForbidden());
        mvc.perform(post("/api/antecedentes/aporte").secure(true).session(session).with(csrf()).with(authentication(auth)).contentType("application/json").content("{\"texto\":\"x\",\"avisoVersion\":\"OTRO\"}")).andExpect(status().isConflict());
        mvc.perform(post("/api/antecedentes/aporte").secure(true).session(session).with(csrf()).with(authentication(auth)).contentType("application/json").content("{\"texto\":\"x\",\"avisoVersion\":\""+AVISO+"\",\"run\":\"1\"}")).andExpect(status().isBadRequest());
        aporte(session,auth," con espacio").andExpect(status().isBadRequest());aporte(session,auth,"x".repeat(4001)).andExpect(status().isBadRequest());
        assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
        aporte(session,auth,"ñ".repeat(4000)).andExpect(status().isOk());
    }

    @Test void registrosSinTokenRunNiTextos(CapturedOutput output)throws Exception{
        var auth=claveUnica("11111111","1");var session=new MockHttpSession();canje(session,token);estado(session,auth);
        var aportado="Relato aportado exclusivamente sintético para la prueba de registros.";
        aporte(session,auth,aportado).andExpect(status().isOk());
        var other=new MockHttpSession();canje(other,token);estado(other,claveUnica("22222222","2"));
        for(var secret:List.of(token,"11111111","22222222",TEXTO_SOLICITADO,aportado))assertFalse(output.getAll().contains(secret),"Dato protegido en el registro");
        for(var table:List.of("operational_event"))for(var row:db.sql.queryForList("SELECT * FROM "+table))for(var v:row.values())
            if(v!=null)assertFalse(List.of(token,"11111111",TEXTO_SOLICITADO,aportado).contains(v.toString()));
    }

    @Test void paginaAntecedentesEsLaAplicacionEstatica()throws Exception{
        mvc.perform(get("/antecedentes").secure(true)).andExpect(status().isOk()).andExpect(forwardedUrl("/index.html"));
    }
}
