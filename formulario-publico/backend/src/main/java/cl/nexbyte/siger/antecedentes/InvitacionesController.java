package cl.nexbyte.siger.antecedentes;

import cl.nexbyte.siger.robustez.FalloTecnico;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

/**
 * Invitaciones SIGER → Formulario (contrato antecedentes-complementarios-v1.0, 2). Bajo el Bearer de integración
 * existente (401); función apagada: 503; {@code X-Siger-Clave}/{@code X-Siger-Firma} sobre la etiqueta y los bytes
 * exactos del cuerpo, antes de interpretar el JSON: 403; lectura estricta: 400.
 */
@RestController @RequestMapping("/integracion/v3/antecedentes/invitaciones")
public class InvitacionesController {
    private final ObjectProvider<InvitacionesAntecedentes> service;
    public InvitacionesController(ObjectProvider<InvitacionesAntecedentes> service){this.service=service;}
    private InvitacionesAntecedentes enabled(){var s=service.getIfAvailable();if(s==null||!s.disponible())throw new FalloTecnico(503);return s;}
    @PostMapping ResponseEntity<Map<String,String>> crear(@RequestHeader(name="X-Siger-Clave",required=false) String clave,
            @RequestHeader(name="X-Siger-Firma",required=false) String firma,HttpServletRequest request)throws java.io.IOException{
        var s=enabled();var body=cuerpo(request);s.verificarFirma(clave,firma,body);return respuesta(s.crear(body));
    }
    @PostMapping("/{publicId}/revocacion") ResponseEntity<Map<String,String>> revocar(@PathVariable String publicId,@RequestHeader(name="X-Siger-Clave",required=false) String clave,
            @RequestHeader(name="X-Siger-Firma",required=false) String firma,HttpServletRequest request)throws java.io.IOException{
        var s=enabled();var body=cuerpo(request);s.verificarFirma(clave,firma,body);return respuesta(s.revocar(publicId,body));
    }
    /** Los bytes exactos, acotados; {@code LimitesCarga} ya rechaza con 413 un cuerpo JSON mayor. */
    static byte[] cuerpo(HttpServletRequest request)throws java.io.IOException{
        var bytes=request.getInputStream().readNBytes(InvitacionesAntecedentes.MAX_CUERPO+1);
        return bytes.length>InvitacionesAntecedentes.MAX_CUERPO?null:bytes;
    }
    private static ResponseEntity<Map<String,String>> respuesta(InvitacionesAntecedentes.Respuesta r){
        return ResponseEntity.status(r.status()).cacheControl(CacheControl.noStore()).contentType(MediaType.APPLICATION_JSON).body(r.cuerpo());
    }
}
