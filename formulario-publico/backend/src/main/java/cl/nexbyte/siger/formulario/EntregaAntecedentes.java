package cl.nexbyte.siger.formulario;

import cl.nexbyte.siger.robustez.*;
import java.security.PublicKey;
import java.time.Instant;
import java.util.*;
import tools.jackson.databind.json.JsonMapper;

/**
 * Entrega {@code ANT-1.0} de antecedentes complementarios (contrato antecedentes-complementarios-v1.0, sección 4).
 * Mismo sobre y mismo sello que 1.0/1.1, con dominios de huella propios. No trae nombres ni datos del expediente:
 * solo el RUN autenticado con ClaveÚnica, el texto aportado y los adjuntos.
 */
public record EntregaAntecedentes(Contenido comunicacion,String sha256,String huellaProcedencia,ComprobanteDigital custodia) implements DocumentoCompleto {
    public static final String VERSION="ANT-1.0",FUENTE="CLAVE_UNICA_USERINFO",NIVEL="IDENTIDAD_AUTENTICADA";
    public static final int MAX_TEXTO=4000,MAX_ADJUNTOS=12;
    public static final long MAX_ARCHIVO=250L*1024*1024,MAX_TOTAL=250L*1024*1024;
    public record Identidad(String runNumero,String runDv,String fuente,String nivel,Instant verificadaEn,UUID evidencia) {
        @Override public String toString(){return "IdentidadAntecedente[protegida]";}
    }
    public record Contenido(String version,UUID id,UUID invitacion,Instant recibidaEn,String avisoVersion,Identidad identidad,
            String texto,List<AdjuntosFormulario.Descriptor> adjuntos) {
        public Contenido {if(adjuntos!=null)adjuntos=List.copyOf(adjuntos);}
        @Override public String toString(){return "AntecedenteComplementario[protegido]";}
    }
    public static String huellaContenido(Contenido c,JsonMapper mapper){return CanonFormulario.huella("ANTECEDENTES_CONTENIDO",c,mapper);}
    public static String huellaProcedencia(Contenido c,JsonMapper mapper){return CanonFormulario.huella("ANTECEDENTES_PROCEDENCIA",c.identidad(),mapper);}

    /** Texto del contrato: sin espacios al inicio ni al final, sin controles salvo el salto de línea ni sustitutos sueltos; largo en puntos de código. */
    public static boolean textoValido(String value,int max){
        if(value==null)return false;int n=value.codePointCount(0,value.length());
        return n>=1&&n<=max&&value.equals(value.strip())&&TextoCanonico.completo(value)&&value.codePoints().noneMatch(c->Character.isISOControl(c)&&c!='\n');
    }
    /** RUN del contrato: número sin ceros a la izquierda y dígito verificador en mayúscula, válido por módulo 11. */
    public static boolean runValido(String numero,String dv){
        if(numero==null||dv==null||!numero.matches("[1-9][0-9]{0,7}")||!dv.matches("[0-9K]"))return false;
        int sum=0,factor=2;for(int i=numero.length()-1;i>=0;i--){sum+=(numero.charAt(i)-'0')*factor;factor=factor==7?2:factor+1;}
        int r=11-sum%11;return dv.equals(r==11?"0":r==10?"K":Integer.toString(r));
    }
    public void validar(Map<String,PublicKey> trust,JsonMapper mapper){
        var c=comunicacion;
        if(c==null||!VERSION.equals(c.version())||c.id()==null||c.invitacion()==null||c.recibidaEn()==null||c.avisoVersion()==null||c.avisoVersion().isBlank()
                ||c.identidad()==null||c.adjuntos()==null||custodia==null)throw new IllegalArgumentException("Integridad de antecedentes inválida");
        var i=c.identidad();
        if(!runValido(i.runNumero(),i.runDv())||!FUENTE.equals(i.fuente())||!NIVEL.equals(i.nivel())||i.verificadaEn()==null||i.evidencia()==null
                ||i.verificadaEn().isAfter(c.recibidaEn()))throw new IllegalArgumentException("Identidad de antecedentes inválida");
        if(c.texto()!=null&&!textoValido(c.texto(),MAX_TEXTO))throw new IllegalArgumentException("Texto de antecedentes inválido");
        if(c.adjuntos().size()>MAX_ADJUNTOS||(c.texto()==null&&c.adjuntos().isEmpty()))throw new IllegalArgumentException("Antecedentes sin contenido");
        long total=0;var ids=new HashSet<UUID>();
        for(var d:c.adjuntos()){
            if(d==null||d.id()==null||!ids.add(d.id())||!textoNombre(d.nombre())||d.tamanio()<1||d.tamanio()>MAX_ARCHIVO||d.sha256()==null||!d.sha256().matches("[a-f0-9]{64}")
                    ||d.tipo()==null||!d.tipo().matches("[a-z]+/[A-Za-z0-9.+-]{1,90}")||!"VALIDADO".equals(d.estado()))throw new IllegalArgumentException("Adjunto de antecedentes inválido");
            total+=d.tamanio();
        }
        if(total>MAX_TOTAL||!huellaContenido(c,mapper).equals(sha256)||!huellaProcedencia(c,mapper).equals(huellaProcedencia))
            throw new IllegalArgumentException("Integridad de antecedentes inválida");
        var proof=custodia.verificar(trust,mapper);
        if(!proof.id().equals(c.id())||!proof.recibidaEn().equals(c.recibidaEn())||!proof.avisoVersion().equals(c.avisoVersion())||!proof.huellaContenido().equals(sha256)||!proof.huellaProcedencia().equals(huellaProcedencia))
            throw new IllegalArgumentException("Custodia no corresponde");
    }
    private static boolean textoNombre(String name){
        return name!=null&&!name.isEmpty()&&name.codePointCount(0,name.length())<=180&&name.codePoints().noneMatch(Character::isISOControl);
    }
    /** El ACK de una entrega {@code ANT-1.0} es el comprobante institucional 1.0 del canal público, sin cambios. */
    public void validarRegistro(RegistroInstitucional ack,Map<String,PublicKey> trust,JsonMapper mapper){
        if(ack==null)throw new IllegalArgumentException("ACK requerido");
        var r=ack.comprobante().verificar(trust,mapper);
        if(r==null||!r.equals(ack.registro())||!r.operacionPublicaId().equals(comunicacion.id())||!r.sha256().equals(sha256)||!r.huellaProcedencia().equals(huellaProcedencia)
                ||!"1.0".equals(r.version())||!"FORMULARIO_WEB_PUBLICO".equals(r.canalOrigen()))throw new IllegalArgumentException("ACK no corresponde a antecedentes");
    }
    @Override public String version(){return comunicacion.version();}
    @Override public UUID id(){return comunicacion.id();}
    @Override public Instant recibidaEn(){return comunicacion.recibidaEn();}
    @Override public String avisoVersion(){return comunicacion.avisoVersion();}
    @Override public List<AdjuntosFormulario.Descriptor> adjuntos(){return comunicacion.adjuntos();}
    @Override public UUID recorridoId(){return comunicacion.id();}
    @Override public boolean conDiscrepancias(){return false;}
    @Override public String toString(){return "EntregaAntecedentes[protegida]";}
}
