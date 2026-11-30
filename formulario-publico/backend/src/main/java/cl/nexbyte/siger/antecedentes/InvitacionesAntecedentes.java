package cl.nexbyte.siger.antecedentes;

import cl.nexbyte.siger.formulario.*;
import cl.nexbyte.siger.robustez.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.dao.DuplicateKeyException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Invitaciones a aportar antecedentes complementarios (contrato antecedentes-complementarios-v1.0, 2 y 3).
 * Guarda solo la huella del token. El RUN esperado y el texto solicitado se anulan al quedar la invitación USADA,
 * REVOCADA o VENCIDA; {@code token_sha256} y {@code cuerpo_sha256} se conservan para la idempotencia. Ningún método
 * registra ni devuelve en errores el token, el RUN ni los textos.
 */
public final class InvitacionesAntecedentes {
    public static final byte[] ETIQUETA="SIGER-INVITACION-v1\n".getBytes(StandardCharsets.US_ASCII);
    public static final int MAX_CUERPO=8192,MAX_TEXTO_SOLICITADO=1000;
    public static final Duration VIGENCIA_MAXIMA=Duration.ofDays(18);
    public record Respuesta(int status,Map<String,String> cuerpo){}
    /** Datos que se muestran al requirente solo tras ClaveÚnica y con su RUN igual al esperado (D66). */
    public record Lista(String textoSolicitado,String folioSiger,Instant venceEn){
        @Override public String toString(){return "InvitacionLista[protegida]";}
    }
    private static final Pattern UUID4=Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"),
        HEX64=Pattern.compile("[0-9a-f]{64}"),FOLIO=Pattern.compile("[A-Z][A-Z0-9]{1,15}-[0-9]{1,19}"),KEY_ID=Pattern.compile("[A-Za-z0-9_-]{1,64}"),
        FIRMA=Pattern.compile("[A-Za-z0-9_-]{86}"),TOKEN=Pattern.compile("[A-Za-z0-9_-]{43}");
    private static final List<String> CREACION=List.of("version","publicId","tokenSha256","runEsperado","textoSolicitado","venceEn","folioSiger"),
        REVOCACION=List.of("version","publicId","causa","revocadaEn"),RUN=List.of("numero","dv");
    private static final JsonMapper ESTRICTO=JsonMapper.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    private final BaseJdbc db;private final JsonMapper mapper;private final Map<String,PublicKey> institucionales;private final Clock clock;

    public InvitacionesAntecedentes(BaseJdbc db,JsonMapper mapper,Map<String,PublicKey> institucionales,Clock clock){
        this.db=Objects.requireNonNull(db);this.mapper=Objects.requireNonNull(mapper);this.institucionales=Map.copyOf(institucionales);this.clock=Objects.requireNonNull(clock);
    }
    public boolean disponible(){return !institucionales.isEmpty();}

    /** Paso 3 del contrato (2.3): la firma se verifica sobre la etiqueta más los bytes exactos, antes de leer el JSON. */
    public void verificarFirma(String keyId,String firma,byte[] cuerpo){
        if(keyId==null||!KEY_ID.matcher(keyId).matches()||firma==null||!FIRMA.matcher(firma).matches()||cuerpo==null)throw new FalloTecnico(403);
        var key=institucionales.get(keyId);if(key==null)throw new FalloTecnico(403);
        try{
            var verifier=Signature.getInstance("Ed25519");verifier.initVerify(key);verifier.update(ETIQUETA);verifier.update(cuerpo);
            if(!verifier.verify(Base64.getUrlDecoder().decode(firma)))throw new FalloTecnico(403);
        }catch(GeneralSecurityException|IllegalArgumentException invalid){throw new FalloTecnico(403);}
    }

    public Respuesta crear(byte[] cuerpo){
        var n=leer(cuerpo,CREACION);
        String publicId=texto(n,"version").equals("1.0")?texto(n,"publicId"):null;
        var run=n.get("runEsperado");
        if(publicId==null||!UUID4.matcher(publicId).matches()||!HEX64.matcher(texto(n,"tokenSha256")).matches()||run==null||!run.isObject()
                ||!new HashSet<>(run.propertyNames()).equals(new HashSet<>(RUN))||run.size()!=RUN.size())throw new FalloTecnico(400);
        String numero=texto(run,"numero"),dv=texto(run,"dv"),solicitado=texto(n,"textoSolicitado"),folio=texto(n,"folioSiger");
        var vence=instante(texto(n,"venceEn"));var now=clock.instant();
        if(!EntregaAntecedentes.runValido(numero,dv)||!EntregaAntecedentes.textoValido(solicitado,MAX_TEXTO_SOLICITADO)||!FOLIO.matcher(folio).matches()
                ||!vence.isAfter(now)||!vence.isBefore(now.plus(VIGENCIA_MAXIMA)))throw new FalloTecnico(400);
        String hash=CanonFormulario.huella("INVITACION_ANTECEDENTES",n,mapper),token=texto(n,"tokenSha256");
        for(int attempt=0;;attempt++) {
            try{return db.transaction(()->{
                var rows=db.sql.queryForList("SELECT estado,cuerpo_sha256,vence_en_ms FROM invitacion_antecedentes WHERE public_id=? FOR UPDATE",publicId);
                if(!rows.isEmpty()){
                    var row=rows.getFirst();var state=row.get("estado").toString();
                    if("REVOCADA".equals(state)||!hash.equals(row.get("cuerpo_sha256")))throw new FalloTecnico(409);
                    return "USADA".equals(state)?new Respuesta(200,respuesta(publicId,"USADA",null)):new Respuesta(200,respuesta(publicId,"VIGENTE",vence));
                }
                if(db.sql.queryForObject("SELECT COUNT(*) FROM invitacion_antecedentes WHERE token_sha256=?",Integer.class,token)!=0)throw new FalloTecnico(409);
                db.sql.update("INSERT INTO invitacion_antecedentes(public_id,estado,token_sha256,cuerpo_sha256,run_numero,run_dv,texto_solicitado,folio_siger,vence_en_ms,creada_ms,registrada_ms) VALUES(?,'VIGENTE',?,?,?,?,?,?,?,?,?)",
                    publicId,token,hash,numero,dv,solicitado,folio,vence.toEpochMilli(),now.toEpochMilli(),now.toEpochMilli());
                db.event("ANTECEDENTES",publicId,"INVITACION_PUBLICADA");
                return new Respuesta(201,respuesta(publicId,"VIGENTE",vence));
            });}catch(DuplicateKeyException race){if(attempt>0)throw new FalloTecnico(409);}
        }
    }

    /** Nunca borra ni responde 404: un publicId desconocido queda REVOCADA (sin token, RUN ni texto) e impide crearlo después. */
    public Respuesta revocar(String ruta,byte[] cuerpo){
        var n=leer(cuerpo,REVOCACION);
        String publicId=texto(n,"publicId"),causa=texto(n,"causa");instante(texto(n,"revocadaEn"));
        if(!"1.0".equals(texto(n,"version"))||!UUID4.matcher(publicId).matches()||!publicId.equals(ruta)||!Set.of("MANUAL","CIERRE_CASO").contains(causa))throw new FalloTecnico(400);
        for(int attempt=0;;attempt++) {
            try{return db.transaction(()->{
                long now=clock.millis();
                var rows=db.sql.queryForList("SELECT estado FROM invitacion_antecedentes WHERE public_id=? FOR UPDATE",publicId);
                if(rows.isEmpty()){
                    db.sql.update("INSERT INTO invitacion_antecedentes(public_id,estado,revocada_ms,causa_revocacion,registrada_ms) VALUES(?,'REVOCADA',?,?,?)",publicId,now,causa,now);
                    db.event("ANTECEDENTES",publicId,"INVITACION_REVOCADA_SIN_CREACION");return new Respuesta(200,respuesta(publicId,"REVOCADA",null));
                }
                var state=rows.getFirst().get("estado").toString();
                if("USADA".equals(state))return new Respuesta(200,respuesta(publicId,"USADA",null));
                if(!"REVOCADA".equals(state)){
                    db.sql.update("UPDATE invitacion_antecedentes SET estado='REVOCADA',revocada_ms=?,causa_revocacion=?,run_numero=NULL,run_dv=NULL,texto_solicitado=NULL WHERE public_id=?",now,causa,publicId);
                    db.event("ANTECEDENTES",publicId,"INVITACION_REVOCADA");
                }
                return new Respuesta(200,respuesta(publicId,"REVOCADA",null));
            });}catch(DuplicateKeyException race){if(attempt>0)throw new FalloTecnico(409);}
        }
    }

    /** Canje del token del fragmento: devuelve la invitación que lleva su huella, si existe, en cualquier estado. */
    public Optional<UUID> canje(String token){
        if(token==null||!TOKEN.matcher(token).matches())return Optional.empty();
        var rows=db.sql.queryForList("SELECT public_id FROM invitacion_antecedentes WHERE token_sha256=?",String.class,sha256(token));
        return rows.isEmpty()?Optional.empty():Optional.of(UUID.fromString(rows.getFirst()));
    }

    /** Lo que ve el requirente: solo con la invitación VIGENTE, antes de venceEn y con su RUN igual al esperado. */
    public Lista disponible(UUID publicId,String runNumero,String runDv){
        if(publicId==null)return null;
        var rows=db.sql.queryForList("SELECT * FROM invitacion_antecedentes WHERE public_id=?",publicId.toString());
        if(rows.isEmpty())return null;var row=rows.getFirst();
        if(!vigente(row,clock.millis())||!coincide(row,runNumero,runDv))return null;
        return new Lista(row.get("texto_solicitado").toString(),row.get("folio_siger").toString(),Instant.ofEpochMilli(((Number)row.get("vence_en_ms")).longValue()));
    }

    /**
     * Dentro de la transacción del aporte: la invitación debe seguir VIGENTE, con el RUN esperado, y {@code recibidaEn}
     * entre su creación y {@code venceEn} (reloj del Formulario). Queda USADA en el mismo acto y se minimiza.
     */
    public UUID reservar(UUID publicId,String runNumero,String runDv,Instant recibidaEn,UUID entrega){
        if(publicId==null||recibidaEn==null||entrega==null)throw new FalloTecnico(409);
        var rows=db.sql.queryForList("SELECT * FROM invitacion_antecedentes WHERE public_id=? FOR UPDATE",publicId.toString());
        if(rows.isEmpty())throw new FalloTecnico(409);var row=rows.getFirst();long at=recibidaEn.toEpochMilli();
        if(!vigente(row,at)||((Number)row.get("creada_ms")).longValue()>at||!coincide(row,runNumero,runDv))throw new FalloTecnico(409);
        if(db.sql.update("UPDATE invitacion_antecedentes SET estado='USADA',usada_ms=?,entrega_id=?,run_numero=NULL,run_dv=NULL,texto_solicitado=NULL WHERE public_id=? AND estado='VIGENTE'",
                at,entrega.toString(),publicId.toString())!=1)throw new FalloTecnico(409);
        db.event("ANTECEDENTES",publicId.toString(),"INVITACION_USADA");
        return publicId;
    }

    /** Vencidas por tiempo: quedan VENCIDA y se anulan el RUN esperado y el texto solicitado. */
    public int minimizarVencidas(){
        return db.sql.update("UPDATE invitacion_antecedentes SET estado='VENCIDA',run_numero=NULL,run_dv=NULL,texto_solicitado=NULL WHERE estado='VIGENTE' AND vence_en_ms<?",clock.millis());
    }

    static boolean vigente(Map<String,Object> row,long at){
        return "VIGENTE".equals(row.get("estado"))&&row.get("vence_en_ms")!=null&&((Number)row.get("vence_en_ms")).longValue()>=at;
    }
    /** Comparación exacta del RUN autenticado con el esperado (D60). */
    static boolean coincide(Map<String,Object> row,String runNumero,String runDv){
        return runNumero!=null&&runDv!=null&&runNumero.equals(row.get("run_numero"))&&runDv.toUpperCase(Locale.ROOT).equals(row.get("run_dv"));
    }
    public static String sha256(String token){
        try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII)));}
        catch(GeneralSecurityException e){throw new IllegalStateException("Huella no disponible");}
    }
    private static Map<String,String> respuesta(String publicId,String estado,Instant vence){
        var body=new LinkedHashMap<String,String>();body.put("publicId",publicId);body.put("estado",estado);if(vence!=null)body.put("venceEn",vence.toString());return body;
    }
    /** Lectura estricta (contrato 1): lista cerrada, sin claves repetidas ni contenido adicional y solo textos donde corresponde. */
    private static JsonNode leer(byte[] cuerpo,List<String> campos){
        if(cuerpo==null||cuerpo.length==0||cuerpo.length>MAX_CUERPO)throw new FalloTecnico(400);
        JsonNode n;
        try{n=ESTRICTO.readTree(cuerpo);}catch(RuntimeException invalid){throw new FalloTecnico(400);}
        if(n==null||!n.isObject()||n.size()!=campos.size()||!new HashSet<>(n.propertyNames()).equals(new HashSet<>(campos)))throw new FalloTecnico(400);
        for(var name:campos)if(!"runEsperado".equals(name)&&!n.get(name).isString())throw new FalloTecnico(400);
        return n;
    }
    private static String texto(JsonNode n,String name){var v=n.get(name);if(v==null||!v.isString())throw new FalloTecnico(400);return v.stringValue();}
    private static Instant instante(String value){
        try{var at=Instant.parse(value);if(!at.toString().equals(value))throw new FalloTecnico(400);return at;}
        catch(java.time.format.DateTimeParseException invalid){throw new FalloTecnico(400);}
    }
}
