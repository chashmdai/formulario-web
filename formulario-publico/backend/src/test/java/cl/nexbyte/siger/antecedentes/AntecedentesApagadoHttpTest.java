package cl.nexbyte.siger.antecedentes;

import cl.nexbyte.siger.identidad.ClaveUnicaProperties;
import java.net.URI;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.context.ApplicationContext;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** D65: apagado por defecto en el Formulario; encenderlo sin ClaveÚnica aprobada rechaza el arranque. */
@SpringBootTest(properties={"siger.claveunica.client-id=test","siger.claveunica.client-secret=test","publico.integracion.token=token-controlado-de-integracion-sintetico-2026"})
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
class AntecedentesApagadoHttpTest {
    static final String BEARER="Bearer token-controlado-de-integracion-sintetico-2026";
    @Autowired MockMvc mvc;@Autowired ApplicationContext context;@Autowired HabilitacionAntecedentes habilitacion;

    @Test void apagadoPorDefectoSinServicioYCon503TrasElBearer()throws Exception{
        assertFalse(habilitacion.habilitado());assertEquals(0,context.getBeanNamesForType(InvitacionesAntecedentes.class).length);
        var ruta="/integracion/v3/antecedentes/invitaciones";
        mvc.perform(post(ruta).secure(true).contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
        mvc.perform(post(ruta).secure(true).header("Authorization",BEARER).contentType("application/json").content("{}")).andExpect(status().isServiceUnavailable());
        mvc.perform(post(ruta+"/77777777-7777-4777-8777-777777777701/revocacion").secure(true).header("Authorization",BEARER).contentType("application/json").content("{}")).andExpect(status().isServiceUnavailable());
        var session=new MockHttpSession();
        mvc.perform(post("/api/antecedentes/canje").secure(true).session(session).with(csrf()).contentType("application/json").content("{\"token\":\"eptkMmcq6qgM_tRZkuEJJhF5jZspeaLvNmp29ZhLrqs\"}")).andExpect(status().isNoContent());
        mvc.perform(get("/api/antecedentes/estado").secure(true).session(session)).andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("REQUIERE_CLAVEUNICA"));
    }

    @Test void encenderExigeClaveUnicaAprobadaRecepcionYMultimedia(){
        var cu=new ClaveUnicaProperties();cu.setHabilitada(true);cu.setCallbackApproved(false);cu.setPublicOrigin(URI.create("https://formulario.defensorianinez.gob.cl"));
        var on=new MockEnvironment().withProperty(HabilitacionAntecedentes.PROPIEDAD,"true").withProperty("formulario.habilitado","true").withProperty("formulario.multimedia.habilitada","true");
        on.setActiveProfiles("jdbc-reception");
        assertThrows(IllegalStateException.class,()->new HabilitacionAntecedentes(on,cu));
        cu.setCallbackApproved(true);assertTrue(new HabilitacionAntecedentes(on,cu).habilitado());
        cu.setHabilitada(false);assertThrows(IllegalStateException.class,()->new HabilitacionAntecedentes(on,cu));cu.setHabilitada(true);
        for(var missing:new String[]{"formulario.habilitado","formulario.multimedia.habilitada"}){
            var env=new MockEnvironment().withProperty(HabilitacionAntecedentes.PROPIEDAD,"true").withProperty("formulario.habilitado","true").withProperty("formulario.multimedia.habilitada","true").withProperty(missing,"false");
            env.setActiveProfiles("jdbc-reception");assertThrows(IllegalStateException.class,()->new HabilitacionAntecedentes(env,cu));
        }
        var noProfile=new MockEnvironment().withProperty(HabilitacionAntecedentes.PROPIEDAD,"true").withProperty("formulario.habilitado","true").withProperty("formulario.multimedia.habilitada","true");
        assertThrows(IllegalStateException.class,()->new HabilitacionAntecedentes(noProfile,cu));
        assertFalse(new HabilitacionAntecedentes(new MockEnvironment(),new ClaveUnicaProperties()).habilitado());
    }
}
