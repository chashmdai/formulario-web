package cl.nexbyte.siger.antecedentes;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.*;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Precisión del contrato (2.3): con toda la integración cerrada ({@code publico.integracion.habilitada=false}), el filtro
 * compartido de {@code /integracion/**} responde 503 antes de mirar el Bearer. No se modifica ese filtro.
 */
@SpringBootTest(properties={"siger.claveunica.client-id=test","siger.claveunica.client-secret=test","publico.integracion.token=token-controlado-de-integracion-sintetico-2026",
    "publico.integracion.habilitada=false"})
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
class AntecedentesIntegracionCerradaHttpTest {
    @Autowired MockMvc mvc;
    @Test void integracionCerradaResponde503AntesDelBearer()throws Exception{
        var ruta="/integracion/v3/antecedentes/invitaciones";
        mvc.perform(post(ruta).secure(true).contentType("application/json").content("{}")).andExpect(status().isServiceUnavailable());
        mvc.perform(post(ruta).secure(true).header("Authorization","Bearer token-controlado-de-integracion-sintetico-2026").contentType("application/json").content("{}")).andExpect(status().isServiceUnavailable());
    }
}
