package cl.nexbyte.siger.config;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.test.web.servlet.MockMvc;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Archivo sintético en {@code src/test/resources/static/assets}, con la variante que produce la compilación de la interfaz. */
@SpringBootTest(properties={"siger.claveunica.client-id=test","siger.claveunica.client-secret=test"})
@AutoConfigureMockMvc(print=MockMvcPrint.NONE)
class RecursosEstaticosTest {
    private static final String ASSET="/assets/prueba-A1b2C3d4.js";
    @Autowired MockMvc mvc;
    @Test void losArchivosConHashQuedanEnElNavegadorYSeEntreganComprimidos()throws Exception {
        mvc.perform(get(ASSET).secure(true).header("Accept-Encoding","gzip, deflate, br, zstd")).andExpect(status().isOk())
                .andExpect(header().string("Content-Encoding","br")).andExpect(header().string("Vary",containsString("Accept-Encoding")))
                .andExpect(header().string("Cache-Control","max-age=31536000, private, immutable")).andExpect(content().contentTypeCompatibleWith("text/javascript"));
        mvc.perform(get(ASSET).secure(true).header("Accept-Encoding","gzip")).andExpect(status().isOk()).andExpect(header().doesNotExist("Content-Encoding")).andExpect(content().string(containsString("sintetico")));
    }
    @Test void soloLosArchivosExistentesSonAlmacenablesYConservanLasCabecerasDeSeguridad()throws Exception {
        mvc.perform(get(ASSET).secure(true)).andExpect(header().string("X-Content-Type-Options","nosniff")).andExpect(header().string("Content-Security-Policy",containsString("script-src 'self'")));
        mvc.perform(get("/assets/inexistente.js").secure(true)).andExpect(status().isNotFound()).andExpect(header().string("Cache-Control",containsString("no-store")));
        mvc.perform(get("/assets/../application.yml").secure(true)).andExpect(status().is4xxClientError());
        for(String path:new String[]{"/api/session","/api/csrf"})mvc.perform(get(path).secure(true)).andExpect(status().isOk()).andExpect(header().string("Cache-Control",containsString("no-store")));
    }
}
