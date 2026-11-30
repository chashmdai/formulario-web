package cl.nexbyte.siger.antecedentes;

import cl.nexbyte.siger.formulario.*;
import cl.nexbyte.siger.robustez.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.Signature;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Prueba permanente de {@code contratos/fixtures/} de antecedentes complementarios (traspaso de A00) con las clases
 * reales del Formulario: {@link CanonFormulario}, {@link ComprobanteDigital}, {@link ComprobanteInstitucional} y la
 * verificación de invitaciones de {@link InvitacionesAntecedentes}.
 */
class AntecedentesContratoFixturesTest {
    static final Path FIXTURES=Path.of("../../contratos/fixtures");
    static final JsonMapper MAPPER=JsonMapper.builder().build();
    static String read(String name)throws Exception{return Files.readString(FIXTURES.resolve(name));}
    static Map<String,java.security.PublicKey> keys(String name)throws Exception{return JdbcRecepcionConfiguration.publicKeys(MAPPER,FIXTURES.resolve(name));}

    @Test void entregasAnt10VerificanHuellasYSelloConLasClasesReales()throws Exception{
        var formulario=keys("public-antecedentes-test.json");
        for(var name:List.of("antecedentes-entrega-texto-v1.0.json","antecedentes-entrega-adjunto-v1.0.json")){
            var text=read(name);var document=DocumentoCompleto.leer(text,MAPPER);
            var delivery=assertInstanceOf(EntregaAntecedentes.class,document,name);
            delivery.validar(formulario,MAPPER);
            assertEquals(CanonFormulario.huella("ANTECEDENTES_CONTENIDO",delivery.comunicacion(),MAPPER),delivery.sha256());
            assertEquals(CanonFormulario.huella("ANTECEDENTES_PROCEDENCIA",delivery.comunicacion().identidad(),MAPPER),delivery.huellaProcedencia());
            var proof=delivery.custodia().verificar(formulario,MAPPER);
            assertEquals(delivery.id(),proof.id());assertEquals("CUSTODIA_PUBLICA",proof.tipoRecepcion());assertEquals("FORMULARIO_PUBLICO_DDN",proof.emisor());
            // El sobre que reescribe el Formulario es el mismo JSON del contrato (orden y nulos incluidos).
            assertEquals(MAPPER.writeValueAsString(MAPPER.readTree(text)),MAPPER.writeValueAsString(delivery),name);
        }
        assertTrue(((EntregaAntecedentes)DocumentoCompleto.leer(read("antecedentes-entrega-texto-v1.0.json"),MAPPER)).adjuntos().isEmpty());
    }
    @Test void ackDeAntecedentesEsElComprobanteInstitucional10SinCambios()throws Exception{
        var delivery=(EntregaAntecedentes)DocumentoCompleto.leer(read("antecedentes-entrega-adjunto-v1.0.json"),MAPPER);
        var ack=MAPPER.readValue(read("registro-antecedentes-v1.0.json"),RegistroInstitucional.class);
        var siger=keys("institution-public-antecedentes-test.json");
        delivery.validarRegistro(ack,siger,MAPPER);
        assertEquals("FORMULARIO_WEB_PUBLICO",ack.registro().canalOrigen());assertEquals("1.0",ack.registro().version());
        assertThrows(IllegalArgumentException.class,()->delivery.validarRegistro(ack,keys("public-antecedentes-test.json"),MAPPER));
    }
    @Test void invitacionesFirmadasConLaEtiquetaYVectorSinEtiquetaRechazado()throws Exception{
        var siger=keys("institution-public-antecedentes-test.json");
        var service=new InvitacionesAntecedentes(new BaseJdbcNoUsada().get(),MAPPER,siger,Clock.fixed(Instant.parse("2026-11-28T15:00:00Z"),ZoneOffset.UTC));
        for(var name:List.of("antecedentes-invitacion-creacion-v1.0.json","antecedentes-invitacion-revocacion-v1.0.json")){
            var f=MAPPER.readTree(read(name));var body=f.path("cuerpo").asString().getBytes(StandardCharsets.UTF_8);
            service.verificarFirma(f.path("cabeceras").path("X-Siger-Clave").asString(),f.path("cabeceras").path("X-Siger-Firma").asString(),body);
            var raw=Signature.getInstance("Ed25519");raw.initVerify(siger.get("antecedentes-siger-test"));raw.update(body);
            assertFalse(raw.verify(Base64.getUrlDecoder().decode(f.path("cabeceras").path("X-Siger-Firma").asString())),"La firma exige la etiqueta");
        }
        var negative=MAPPER.readTree(read("antecedentes-invitacion-sin-etiqueta-v1.0.json"));
        assertEquals(403,assertThrows(FalloTecnico.class,()->service.verificarFirma(negative.path("cabeceras").path("X-Siger-Clave").asString(),
            negative.path("cabeceras").path("X-Siger-Firma").asString(),negative.path("cuerpo").asString().getBytes(StandardCharsets.UTF_8))).status);
        var creation=MAPPER.readTree(read("antecedentes-invitacion-creacion-v1.0.json"));
        assertEquals(MAPPER.readTree(creation.path("cuerpo").asString()).path("tokenSha256").asString(),InvitacionesAntecedentes.sha256(creation.path("tokenPrueba").asString()));
    }
    /** La verificación de firma no toca la base: un pool que nunca se abre. */
    static final class BaseJdbcNoUsada {
        BaseJdbc get(){return new BaseJdbc("jdbc:h2:mem:no-usada-"+UUID.randomUUID(),"sa","",1);}
    }
}
