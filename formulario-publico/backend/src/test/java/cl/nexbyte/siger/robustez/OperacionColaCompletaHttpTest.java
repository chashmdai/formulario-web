package cl.nexbyte.siger.robustez;

import cl.nexbyte.siger.config.OrigenCliente;
import cl.nexbyte.siger.formulario.*;
import java.nio.file.Files;
import java.security.KeyPairGenerator;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.json.JsonMapper;
import static cl.nexbyte.siger.formulario.IdentificacionCiudadana.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Cola activa visible para operación y respuesta ante una base sin conexiones libres. Base propia y datos sintéticos. */
@WebMvcTest(properties={"operacion.token=operacion-sintetica-cola-completa-2026"})
@ContextConfiguration(classes={OperacionController.class,ReintentosController.class,FormularioController.class,OperacionSecurity.class,ErroresTecnicos.class,
    OrigenCliente.class,OperacionColaCompletaHttpTest.Fixture.class})
@ActiveProfiles("jdbc-reception")
class OperacionColaCompletaHttpTest {
    private static final String TOKEN="Bearer operacion-sintetica-cola-completa-2026",ROOT="/operacion/v1/formulario-completo";
    @TestConfiguration @EnableWebSecurity static class Fixture {
        @Bean(destroyMethod="close") BaseJdbc colaDb()throws Exception{
            var url="jdbc:h2:file:"+Files.createTempDirectory("cola-completa-").resolve("db")+";DB_CLOSE_ON_EXIT=FALSE";
            try(var m=new BaseJdbc(url,"sa","",2)){m.migrate("publico");}return new BaseJdbc(url,"sa","",1);
        }
        @Bean ControlesOperacion controles(BaseJdbc db){return new ControlesOperacion(db);}
        @Bean RecorridosJdbc recorridos(BaseJdbc db,JsonMapper mapper){return new RecorridosJdbc(db,mapper,r->{throw new AssertionError("Sin proveedor");},r->false,Clock.systemUTC(),new byte[32],"ADULTO_LAB_1","NNA_LAB_1");}
        @Bean RecepcionJdbc legado(){return org.mockito.Mockito.mock(RecepcionJdbc.class);}
        @Bean RecepcionFormularioJdbc completo(BaseJdbc db,RecorridosJdbc recorridos,JsonMapper mapper)throws Exception{
            var key=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();var ack=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
            return new RecepcionFormularioJdbc(db,recorridos,new AdjuntosFormulario(db,recorridos,b->true),mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),
                "publico",key.getPrivate(),Map.of("publico",key.getPublic()),Map.of("institucion",ack.getPublic()),Clock.systemUTC(),true);
        }
        @Bean @org.springframework.core.annotation.Order(9) SecurityFilterChain ciudadana(HttpSecurity http)throws Exception{return http.csrf(c->c.disable()).authorizeHttpRequests(a->a.anyRequest().permitAll()).build();}
    }
    @Autowired MockMvc mvc;@Autowired BaseJdbc db;@Autowired RecorridosJdbc recorridos;@Autowired RecepcionFormularioJdbc service;@Autowired JsonMapper mapper;
    private UUID enviar(String session,String address){
        var journey=recorridos.iniciar(Tipo.NNA,false,"NNA_LAB_1",session,address).id();
        recorridos.identificar(journey,"presentador-nna",Rol.PRESENTADOR,null,null,session,address,null);
        recorridos.declarar(journey,"presentador-nna",Map.of("primerNombre","NOMBRE","primerApellido","APELLIDO"),session);
        return service.recibir(UUID.randomUUID(),journey,session,new DatosFormulario(Map.of("nna-region","13","nna-primary-method","unsafe","nna-story","Relato reservado"),List.of(),List.of(),List.of())).id();
    }

    @Test void operacionEncuentraYReponeLaCuarentenaSinVerContenido()throws Exception{
        var c=new ControlesOperacion(db);c.cambiar(c.estado().revision(),true,true,"NORMAL","PRUEBA_LOCAL");
        var stuck=enviar("a".repeat(64),"192.0.2.1");service.fallo(stuck,service.reclamar(1).getFirst().reserva(),"CONTRATO_INVALIDO");enviar("b".repeat(64),"192.0.2.2");
        for(var path:List.of("/entregas","/entregas-pendientes")){
            mvc.perform(get(ROOT+path).secure(true)).andExpect(status().isUnauthorized());
            mvc.perform(get(ROOT+path).header("Authorization",TOKEN)).andExpect(status().isForbidden());
        }
        mvc.perform(get(ROOT+"/entregas").secure(true).header("Authorization",TOKEN)).andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
            .andExpect(jsonPath("$.length()").value(2)).andExpect(jsonPath("$[?(@.STATE=='CUARENTENA' || @.state=='CUARENTENA')]").isNotEmpty());
        var body=mvc.perform(get(ROOT+"/entregas-pendientes").secure(true).header("Authorization",TOKEN)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        for(var secret:List.of("Relato","NOMBRE","APELLIDO","a".repeat(64),"huella","request_hash"))assertFalse(body.contains(secret));
        var first=new TreeMap<String,Object>(String.CASE_INSENSITIVE_ORDER);first.putAll(mapper.readValue(body,List.class).getFirst() instanceof Map<?,?> m?texto(m):Map.of());
        assertEquals(stuck.toString(),first.get("id"));assertEquals("CONTRATO_INVALIDO",first.get("last_error"));
        mvc.perform(post(ROOT+"/entregas/"+stuck+"/reintentar").secure(true).header("Authorization",TOKEN).contentType("application/json")
            .content("{\"intentosEsperados\":"+first.get("attempts")+",\"motivo\":\"CORRECCION_ADAPTADOR\"}")).andExpect(status().isNoContent());
        assertEquals("PENDIENTE",db.sql.queryForObject("SELECT state FROM citizen_submission WHERE id=?",String.class,stuck.toString()));
    }
    private static Map<String,Object> texto(Map<?,?> source){var out=new HashMap<String,Object>();source.forEach((k,v)->out.put(k.toString(),v));return out;}

    /** El navegador solo trata 429 y 503 como pausa: con 500 marcaba el archivo o el ingreso como rechazado. */
    @Test void sinConexionesLibresResponde503ConReintentoYSeRecupera()throws Exception{
        var held=new CountDownLatch(1);var release=new CountDownLatch(1);
        var body="{\"tipo\":\"NNA\",\"aceptaCanalDigital\":false,\"avisoVersion\":\"NNA_LAB_1\"}";
        try(var pool=Executors.newSingleThreadExecutor()){
            var busy=pool.submit(()->db.sql.execute((org.springframework.jdbc.core.ConnectionCallback<Void>)connection->{held.countDown();try{release.await(20,TimeUnit.SECONDS);}catch(InterruptedException e){Thread.currentThread().interrupt();}return null;}));
            assertTrue(held.await(5,TimeUnit.SECONDS));
            try{mvc.perform(post("/api/formulario/recorridos").secure(true).with(r->{r.setRemoteAddr("192.0.2.9");return r;}).contentType("application/json").content(body))
                .andExpect(status().is(HttpStatus.SERVICE_UNAVAILABLE.value())).andExpect(header().string("Retry-After","2")).andExpect(header().string("Cache-Control","no-store"));}
            finally{release.countDown();}
            busy.get(5,TimeUnit.SECONDS);
        }
        mvc.perform(post("/api/formulario/recorridos").secure(true).with(r->{r.setRemoteAddr("192.0.2.9");return r;}).contentType("application/json").content(body)).andExpect(status().isOk());
    }
}
