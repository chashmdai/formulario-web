package cl.nexbyte.siger.antecedentes;

import cl.nexbyte.siger.comunicaciones.SesionIngreso;
import cl.nexbyte.siger.formulario.*;
import cl.nexbyte.siger.identidad.*;
import cl.nexbyte.siger.robustez.FalloTecnico;
import jakarta.servlet.http.*;
import java.time.Instant;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.util.WebUtils;
import tools.jackson.databind.json.JsonMapper;

/**
 * Aporte del requirente (contrato antecedentes-complementarios-v1.0, 3). El token llega solo en el cuerpo del canje y
 * la sesión guarda únicamente el publicId. Antes de ClaveÚnica, canje y estado responden igual para cualquier token
 * (D60); el texto solicitado y el folio se muestran solo con la sesión ClaveÚnica y el RUN igual al esperado (D66).
 */
@RestController @RequestMapping("/api/antecedentes")
public class AntecedentesController {
    public static final String SIN_ENLACE="SIN_ENLACE",REQUIERE_CLAVEUNICA="REQUIERE_CLAVEUNICA",NO_DISPONIBLE="NO_DISPONIBLE",LISTA="LISTA",ENTREGADA="ENTREGADA";
    static final int MAX_CANJE=512,MAX_APORTE=32768;
    public record Canje(String token){@Override public String toString(){return "Canje[protegido]";}}
    public record Aporte(String texto,String avisoVersion){@Override public String toString(){return "Aporte[protegido]";}}
    public record Vista(String estado,String textoSolicitado,String folioSiger,Instant venceEn,UUID recorrido,String avisoVersion,
            RecepcionFormularioJdbc.ComprobanteAntecedente comprobante){
        static Vista solo(String estado){return new Vista(estado,null,null,null,null,null,null);}
        @Override public String toString(){return "VistaAntecedentes[protegida]";}
    }
    private final ObjectProvider<InvitacionesAntecedentes> invitaciones;private final ObjectProvider<RecepcionFormularioJdbc> recepcion;
    private final ObjectProvider<RecorridosJdbc> recorridos;private final cl.nexbyte.siger.config.OrigenCliente origen;private final JsonMapper mapper;
    public AntecedentesController(ObjectProvider<InvitacionesAntecedentes> invitaciones,ObjectProvider<RecepcionFormularioJdbc> recepcion,
            ObjectProvider<RecorridosJdbc> recorridos,cl.nexbyte.siger.config.OrigenCliente origen,JsonMapper mapper){
        this.invitaciones=invitaciones;this.recepcion=recepcion;this.recorridos=recorridos;this.origen=origen;this.mapper=mapper;
    }
    private static <T>ResponseEntity<T> ok(T value){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);}
    private static void seguro(HttpServletRequest request){if(!request.isSecure())throw new FalloTecnico(403);}

    /** Siempre 204: no revela si el token corresponde a una invitación, ni su estado. */
    @PostMapping("/canje") ResponseEntity<Void> canje(HttpServletRequest request)throws java.io.IOException{
        seguro(request);var body=leer(request,MAX_CANJE,Canje.class);
        var service=invitaciones.getIfAvailable();
        String value=service==null?SesionAntecedentes.NINGUNA:service.canje(body.token()).map(UUID::toString).orElse(SesionAntecedentes.NINGUNA);
        var session=request.getSession();
        synchronized(WebUtils.getSessionMutex(session)){
            session.removeAttribute(SesionAntecedentes.RECORRIDO);session.removeAttribute(SesionAntecedentes.ENTREGA);
            session.setAttribute(SesionAntecedentes.CANJE,value);
        }
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @GetMapping("/estado") ResponseEntity<Vista> estado(HttpServletRequest request,Authentication auth){
        seguro(request);var session=request.getSession(false);
        var canje=session==null?null:(String)session.getAttribute(SesionAntecedentes.CANJE);
        if(canje==null)return ok(Vista.solo(SIN_ENLACE));
        var identity=identidad(auth);
        if(identity==null)return ok(Vista.solo(REQUIERE_CLAVEUNICA));
        return ok(vista(request,session,canje,identity));
    }

    @PostMapping("/aporte") ResponseEntity<Vista> aporte(HttpServletRequest request,Authentication auth)throws java.io.IOException{
        seguro(request);var identity=identidad(auth);if(identity==null)throw new FalloTecnico(401);
        var body=leer(request,MAX_APORTE,Aporte.class);
        var session=request.getSession(false);if(session==null)throw new FalloTecnico(409);
        var inv=invitaciones.getIfAvailable();var reception=recepcion.getIfAvailable();var journeys=recorridos.getIfAvailable();
        if(inv==null||reception==null||journeys==null)throw new FalloTecnico(503);
        var canje=(String)session.getAttribute(SesionAntecedentes.CANJE);var journey=(UUID)session.getAttribute(SesionAntecedentes.RECORRIDO);
        if(canje==null||SesionAntecedentes.NINGUNA.equals(canje)||journey==null)throw new FalloTecnico(409);
        if(body.avisoVersion()==null||!journeys.aviso(IdentificacionCiudadana.Tipo.ADULTO_DECLARADO).equals(body.avisoVersion()))throw new FalloTecnico(409);
        var publicId=UUID.fromString(canje);var person=identity.identidad();
        var identidad=new EntregaAntecedentes.Identidad(person.runNumero(),person.runDv().toUpperCase(java.util.Locale.ROOT),EntregaAntecedentes.FUENTE,EntregaAntecedentes.NIVEL,
            identity.evidencia().verificadaEn(),identity.evidencia().id());
        reception.recibirAntecedente(journey,SesionIngreso.actual(request),body.texto(),body.avisoVersion(),identidad,
            (at,entrega)->inv.reservar(publicId,identidad.runNumero(),identidad.runDv(),at,entrega));
        synchronized(WebUtils.getSessionMutex(session)){session.setAttribute(SesionAntecedentes.ENTREGA,journey);}
        return ok(vista(request,session,canje,identity));
    }

    private Vista vista(HttpServletRequest request,HttpSession session,String canje,Autenticado identity){
        var inv=invitaciones.getIfAvailable();var reception=recepcion.getIfAvailable();var journeys=recorridos.getIfAvailable();
        if(inv==null||reception==null||journeys==null)return Vista.solo(NO_DISPONIBLE);
        var delivered=(UUID)session.getAttribute(SesionAntecedentes.ENTREGA);
        if(delivered!=null){
            try{return new Vista(ENTREGADA,null,null,null,null,null,reception.consultarAntecedente(delivered,SesionIngreso.actual(request)));}
            catch(FalloTecnico missing){return Vista.solo(NO_DISPONIBLE);}
        }
        if(SesionAntecedentes.NINGUNA.equals(canje))return Vista.solo(NO_DISPONIBLE);
        var person=identity.identidad();
        var lista=inv.disponible(UUID.fromString(canje),person.runNumero(),person.runDv());
        if(lista==null)return Vista.solo(NO_DISPONIBLE);
        var owner=SesionIngreso.iniciar(request);UUID journey;
        synchronized(WebUtils.getSessionMutex(session)){
            journey=(UUID)session.getAttribute(SesionAntecedentes.RECORRIDO);
            if(journey==null||!journeys.antecedenteAbierto(journey,owner)){journey=journeys.iniciarAntecedente(owner,origen.de(request));session.setAttribute(SesionAntecedentes.RECORRIDO,journey);}
        }
        return new Vista(LISTA,lista.textoSolicitado(),lista.folioSiger(),lista.venceEn(),journey,journeys.aviso(IdentificacionCiudadana.Tipo.ADULTO_DECLARADO),null);
    }

    /** Solo una sesión ClaveÚnica con su evidencia de userinfo y los componentes del RUN; nunca la identificación declarada. */
    private record Autenticado(IdentidadVerificada identidad,EvidenciaAutenticacion evidencia){}
    private static Autenticado identidad(Authentication auth){
        if(auth!=null&&auth.isAuthenticated()&&auth.getPrincipal() instanceof IdentidadVerificada value&&auth.getDetails() instanceof EvidenciaAutenticacion proof
                &&proof.corresponde(value)&&value.runNumero()!=null&&value.runDv()!=null)return new Autenticado(value,proof);
        return null;
    }
    private <T>T leer(HttpServletRequest request,int max,Class<T> type)throws java.io.IOException{
        if(request.getContentLengthLong()>max)throw new FalloTecnico(413);
        var bytes=request.getInputStream().readNBytes(max+1);if(bytes.length>max)throw new FalloTecnico(413);
        try{var value=mapper.readValue(bytes,type);if(value==null)throw new FalloTecnico(400);return value;}
        catch(tools.jackson.core.JacksonException invalid){throw new FalloTecnico(400);}
    }
}
