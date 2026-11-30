package cl.nexbyte.siger.formulario;

import cl.nexbyte.siger.robustez.*;
import java.security.PublicKey;
import java.time.Instant;
import java.util.*;
import tools.jackson.databind.json.JsonMapper;

/**
 * Documento custodiado en {@code citizen_submission}: el formulario completo 1.0/1.1 o la entrega de antecedentes
 * complementarios {@code ANT-1.0}. Un único lector para la recepción, el PULL/ACK y el ciclo de vida de custodia;
 * para 1.0 y 1.1 lee exactamente lo mismo que antes ({@link EntregaFormulario}).
 */
public sealed interface DocumentoCompleto permits EntregaFormulario, EntregaAntecedentes {
    String sha256();
    String huellaProcedencia();
    ComprobanteDigital custodia();
    String version();
    UUID id();
    Instant recibidaEn();
    String avisoVersion();
    List<AdjuntosFormulario.Descriptor> adjuntos();
    /** Recorrido propietario de los adjuntos. En {@code ANT-1.0} coincide con el identificador de la operación. */
    UUID recorridoId();
    /** Discrepancias de procedencia pendientes; una entrega de antecedentes no tiene. */
    boolean conDiscrepancias();
    void validar(Map<String,PublicKey> trust,JsonMapper mapper);
    void validarRegistro(RegistroInstitucional ack,Map<String,PublicKey> trust,JsonMapper mapper);

    static DocumentoCompleto leer(String body,JsonMapper mapper){
        if(body==null)throw new IllegalArgumentException("Documento ausente");
        var tree=mapper.readTree(body);
        if(EntregaAntecedentes.VERSION.equals(tree.path("comunicacion").path("version").asString(null)))
            return mapper.treeToValue(tree,EntregaAntecedentes.class);
        return mapper.readValue(body,EntregaFormulario.class);
    }
}
