package cl.nexbyte.siger.antecedentes;

/** Atributos de la sesión del aporte. Nunca guardan el token: solo el publicId canjeado, el recorrido y la entrega. */
public final class SesionAntecedentes {
    public static final String CANJE=SesionAntecedentes.class.getName()+".canje";
    public static final String RECORRIDO=SesionAntecedentes.class.getName()+".recorrido";
    public static final String ENTREGA=SesionAntecedentes.class.getName()+".entrega";
    /** Canje hecho con un token que no corresponde a ninguna invitación: se responde igual que con uno válido. */
    public static final String NINGUNA="NINGUNA";
    private SesionAntecedentes(){}
}
