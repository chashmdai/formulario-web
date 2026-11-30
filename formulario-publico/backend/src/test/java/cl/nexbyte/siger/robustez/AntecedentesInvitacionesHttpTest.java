package cl.nexbyte.siger.robustez;

import cl.nexbyte.siger.antecedentes.InvitacionesAntecedentes;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.*;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.context.annotation.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Invitaciones SIGER → Formulario (contrato antecedentes-complementarios-v1.0, 2) con los fixtures y una clave efímera. */
@SpringBootTest(properties={"siger.claveunica.client-id=test","siger.claveunica.client-secret=test","publico.integracion.token=token-controlado-de-integracion-sintetico-2026"})
@AutoConfigureMockMvc(print=MockMvcPrint.NONE) @Import(AntecedentesInvitacionesHttpTest.Fixture.class)
class AntecedentesInvitacionesHttpTest {
    static final String BEARER="Bearer token-controlado-de-integracion-sintetico-2026",RUTA="/integracion/v3/antecedentes/invitaciones";
    static final Path FIXTURES=Path.of("../../contratos/fixtures");
    static final Instant AHORA=Instant.parse("2026-11-28T15:00:00Z");
    static final KeyPair PRUEBA;
    static {try{PRUEBA=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();}catch(GeneralSecurityException e){throw new ExceptionInInitializerError(e);}}
    @Autowired MockMvc mvc;@Autowired BaseJdbc db;@Autowired JsonMapper mapper;
    @TestConfiguration static class Fixture {
        @Bean(destroyMethod="close") BaseJdbc antecedentesInvitacionesDb()throws Exception{return TestDatabase.open(Files.createTempDirectory("antecedentes-invitaciones-"));}
        @Bean InvitacionesAntecedentes invitaciones(BaseJdbc db,JsonMapper mapper)throws Exception{
            var keys=new HashMap<>(JdbcRecepcionConfiguration.publicKeys(mapper,FIXTURES.resolve("institution-public-antecedentes-test.json")));keys.put("prueba-siger",PRUEBA.getPublic());
            return new InvitacionesAntecedentes(db,mapper,keys,Clock.fixed(AHORA,ZoneOffset.UTC));
        }
    }
    @BeforeEach @AfterEach void limpiar(){db.sql.update("DELETE FROM invitacion_antecedentes");}

    static String firmar(byte[] body,boolean etiqueta)throws Exception{
        var s=Signature.getInstance("Ed25519");s.initSign(PRUEBA.getPrivate());if(etiqueta)s.update(InvitacionesAntecedentes.ETIQUETA);s.update(body);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(s.sign());
    }
    MockHttpServletRequestBuilder firmado(String path,byte[] body)throws Exception{
        return post(path).secure(true).header("Authorization",BEARER).header("X-Siger-Clave","prueba-siger").header("X-Siger-Firma",firmar(body,true)).contentType("application/json").content(body);
    }
    static String uuid(){return UUID.randomUUID().toString();}
    static String token(){var b=new byte[32];new SecureRandom().nextBytes(b);return Base64.getUrlEncoder().withoutPadding().encodeToString(b);}
    Map<String,Object> creacion(String publicId,String token){
        var o=new LinkedHashMap<String,Object>();o.put("version","1.0");o.put("publicId",publicId);o.put("tokenSha256",InvitacionesAntecedentes.sha256(token));
        o.put("runEsperado",new LinkedHashMap<>(Map.of("numero","11111111","dv","1")));o.put("textoSolicitado","Certificado sintético solicitado.");
        o.put("venceEn","2026-12-14T02:59:59Z");o.put("folioSiger","COMA-123");return o;
    }
    byte[] json(Object value){return mapper.writeValueAsBytes(value);}
    byte[] revocacion(String publicId){var o=new LinkedHashMap<String,Object>();o.put("version","1.0");o.put("publicId",publicId);o.put("causa","MANUAL");o.put("revocadaEn","2026-11-29T10:00:00Z");return json(o);}

    @Test void fixturesDelContratoCreanRepitenRevocanYNoReviven()throws Exception{
        var creation=mapper.readTree(Files.readString(FIXTURES.resolve("antecedentes-invitacion-creacion-v1.0.json")));
        var revocation=mapper.readTree(Files.readString(FIXTURES.resolve("antecedentes-invitacion-revocacion-v1.0.json")));
        var negative=mapper.readTree(Files.readString(FIXTURES.resolve("antecedentes-invitacion-sin-etiqueta-v1.0.json")));
        for(int i=0;i<2;i++)mvc.perform(fixture(creation)).andExpect(status().is(i==0?201:200)).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(jsonPath("$.publicId").value("77777777-7777-4777-8777-777777777701")).andExpect(jsonPath("$.estado").value("VIGENTE")).andExpect(jsonPath("$.venceEn").value("2026-12-14T02:59:59Z"));
        mvc.perform(fixture(negative)).andExpect(status().isForbidden());
        for(int i=0;i<2;i++)mvc.perform(fixture(revocation)).andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("REVOCADA"));
        mvc.perform(fixture(creation)).andExpect(status().isConflict());
        var row=db.sql.queryForMap("SELECT * FROM invitacion_antecedentes WHERE public_id='77777777-7777-4777-8777-777777777701'");
        assertEquals("REVOCADA",row.get("estado"));assertNull(row.get("run_numero"));assertNull(row.get("texto_solicitado"));assertNotNull(row.get("token_sha256"));assertNotNull(row.get("cuerpo_sha256"));
    }
    MockHttpServletRequestBuilder fixture(tools.jackson.databind.JsonNode f){
        return post(f.path("ruta").asString()).secure(true).header("Authorization",BEARER).header("X-Siger-Clave",f.path("cabeceras").path("X-Siger-Clave").asString())
            .header("X-Siger-Firma",f.path("cabeceras").path("X-Siger-Firma").asString()).contentType("application/json").content(f.path("cuerpo").asString().getBytes(StandardCharsets.UTF_8));
    }

    @Test void ordenDeVerificacion401403Y400ConLaFirmaAntesDelJson()throws Exception{
        var body=json(creacion(uuid(),token()));
        mvc.perform(post(RUTA).secure(true).header("X-Siger-Clave","prueba-siger").header("X-Siger-Firma",firmar(body,true)).contentType("application/json").content(body)).andExpect(status().isUnauthorized());
        mvc.perform(post(RUTA).secure(true).header("Authorization","Bearer otro-token-de-integracion-que-no-corresponde").contentType("application/json").content("{")).andExpect(status().isUnauthorized());
        // Bearer solo, sin firma, con etiqueta ajena o con clave desconocida: 403.
        mvc.perform(post(RUTA).secure(true).header("Authorization",BEARER).contentType("application/json").content(body)).andExpect(status().isForbidden());
        mvc.perform(post(RUTA).secure(true).header("Authorization",BEARER).header("X-Siger-Clave","prueba-siger").header("X-Siger-Firma",firmar(body,false)).contentType("application/json").content(body)).andExpect(status().isForbidden());
        mvc.perform(post(RUTA).secure(true).header("Authorization",BEARER).header("X-Siger-Clave","desconocida").header("X-Siger-Firma",firmar(body,true)).contentType("application/json").content(body)).andExpect(status().isForbidden());
        // La firma se verifica antes de interpretar el JSON: un cuerpo ilegible con firma inválida es 403, no 400.
        var broken="{\"version\":".getBytes(StandardCharsets.UTF_8);
        mvc.perform(post(RUTA).secure(true).header("Authorization",BEARER).header("X-Siger-Clave","prueba-siger").header("X-Siger-Firma",firmar(body,true)).contentType("application/json").content(broken)).andExpect(status().isForbidden());
        mvc.perform(firmado(RUTA,broken)).andExpect(status().isBadRequest());
        mvc.perform(firmado(RUTA,body)).andExpect(status().isCreated());
        assertEquals(1,db.sql.queryForObject("SELECT COUNT(*) FROM invitacion_antecedentes",Integer.class));
    }

    @Test void lecturaEstrictaYReglasDeCadaCampo()throws Exception{
        var extra=creacion(uuid(),token());extra.put("otro","x");mvc.perform(firmado(RUTA,json(extra))).andExpect(status().isBadRequest());
        var missing=creacion(uuid(),token());missing.remove("folioSiger");mvc.perform(firmado(RUTA,json(missing))).andExpect(status().isBadRequest());
        var run=creacion(uuid(),token());((Map<String,Object>)run.get("runEsperado")).put("extra","1");mvc.perform(firmado(RUTA,json(run))).andExpect(status().isBadRequest());
        var duplicate=new String(json(creacion(uuid(),token())),StandardCharsets.UTF_8).replace("\"version\":\"1.0\"","\"version\":\"1.0\",\"version\":\"1.0\"");
        mvc.perform(firmado(RUTA,duplicate.getBytes(StandardCharsets.UTF_8))).andExpect(status().isBadRequest());
        var invalid=List.<Map.Entry<String,Object>>of(Map.entry("version","1.1"),Map.entry("publicId","77777777-7777-1777-8777-777777777701"),Map.entry("tokenSha256","AB".repeat(32)),
            Map.entry("runEsperado",Map.of("numero","11111111","dv","2")),Map.entry("runEsperado",Map.of("numero","01111111","dv","1")),Map.entry("textoSolicitado"," con espacio"),
            Map.entry("textoSolicitado","x".repeat(1001)),Map.entry("textoSolicitado","control\u0007"),Map.entry("venceEn","2026-12-14T02:59:59.000Z"),Map.entry("venceEn","2026-11-28T14:00:00Z"),
            Map.entry("venceEn","2026-12-17T15:00:00Z"),Map.entry("folioSiger","coma-123"),Map.entry("folioSiger",1));
        for(var e:invalid){var body=creacion(uuid(),token());body.put(e.getKey(),e.getValue());mvc.perform(firmado(RUTA,json(body))).andExpect(status().isBadRequest());}
        var limit=creacion(uuid(),token());limit.put("textoSolicitado","ñ".repeat(1000));mvc.perform(firmado(RUTA,json(limit))).andExpect(status().isCreated());
        var id=uuid();mvc.perform(firmado(RUTA+"/"+uuid()+"/revocacion",revocacion(id))).andExpect(status().isBadRequest());
        var cause=new LinkedHashMap<String,Object>(mapper.readValue(revocacion(id),Map.class));cause.put("causa","OTRA");mvc.perform(firmado(RUTA+"/"+id+"/revocacion",json(cause))).andExpect(status().isBadRequest());
        assertEquals(1,db.sql.queryForObject("SELECT COUNT(*) FROM invitacion_antecedentes",Integer.class));
    }

    @Test void revocadaDesconocidaQuedaRegistradaEImpideCrearla()throws Exception{
        var id=uuid();
        mvc.perform(firmado(RUTA+"/"+id+"/revocacion",revocacion(id))).andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("REVOCADA"));
        var row=db.sql.queryForMap("SELECT * FROM invitacion_antecedentes WHERE public_id=?",id);
        assertNull(row.get("token_sha256"));assertNull(row.get("run_numero"));assertNull(row.get("texto_solicitado"));
        mvc.perform(firmado(RUTA,json(creacion(id,token())))).andExpect(status().isConflict());
        assertEquals("REVOCADA",db.sql.queryForObject("SELECT estado FROM invitacion_antecedentes WHERE public_id=?",String.class,id));
    }

    @Test void idempotenciaPorValoresYUsadaResponde200()throws Exception{
        var id=uuid();var token=token();var body=json(creacion(id,token));
        mvc.perform(firmado(RUTA,body)).andExpect(status().isCreated());
        var other=creacion(id,token);other.put("textoSolicitado","Otro texto");mvc.perform(firmado(RUTA,json(other))).andExpect(status().isConflict());
        mvc.perform(firmado(RUTA,json(creacion(uuid(),token)))).andExpect(status().isConflict());
        db.sql.update("UPDATE invitacion_antecedentes SET estado='USADA',run_numero=NULL,run_dv=NULL,texto_solicitado=NULL WHERE public_id=?",id);
        mvc.perform(firmado(RUTA,body)).andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("USADA"));
        mvc.perform(firmado(RUTA,json(other))).andExpect(status().isConflict());
        mvc.perform(firmado(RUTA+"/"+id+"/revocacion",revocacion(id))).andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("USADA"));
        assertEquals("USADA",db.sql.queryForObject("SELECT estado FROM invitacion_antecedentes WHERE public_id=?",String.class,id));
    }

    @Test void vencidasSeMinimizanConservandoLasHuellas()throws Exception{
        var id=uuid();mvc.perform(firmado(RUTA,json(creacion(id,token())))).andExpect(status().isCreated());
        db.sql.update("UPDATE invitacion_antecedentes SET vence_en_ms=? WHERE public_id=?",AHORA.minusSeconds(1).toEpochMilli(),id);
        var service=new InvitacionesAntecedentes(db,mapper,Map.of(),Clock.fixed(AHORA,ZoneOffset.UTC));assertEquals(1,service.minimizarVencidas());
        var row=db.sql.queryForMap("SELECT * FROM invitacion_antecedentes WHERE public_id=?",id);
        assertEquals("VENCIDA",row.get("estado"));assertNull(row.get("run_numero"));assertNull(row.get("run_dv"));assertNull(row.get("texto_solicitado"));
        assertNotNull(row.get("token_sha256"));assertNotNull(row.get("cuerpo_sha256"));
    }
}
