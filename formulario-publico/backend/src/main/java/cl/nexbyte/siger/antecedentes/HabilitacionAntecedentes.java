package cl.nexbyte.siger.antecedentes;

import cl.nexbyte.siger.identidad.ClaveUnicaProperties;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/**
 * D65: las invitaciones nacen apagadas ({@code formulario.antecedentes.habilitado=false}). Encenderlas exige ClaveÚnica
 * habilitada y aprobada ({@code callback-approved}), la recepción del formulario completo y el almacén multimedia;
 * si falta algo, el arranque se rechaza.
 */
@Component
public final class HabilitacionAntecedentes {
    public static final String PROPIEDAD="formulario.antecedentes.habilitado";
    private final boolean enabled;
    public HabilitacionAntecedentes(Environment env,ClaveUnicaProperties cu){
        enabled=env.getProperty(PROPIEDAD,Boolean.class,false);
        if(enabled&&(!cu.isHabilitada()||!cu.isCallbackApproved()||!env.matchesProfiles("jdbc-reception")
                ||!env.getProperty("formulario.habilitado",Boolean.class,false)||!env.getProperty("formulario.multimedia.habilitada",Boolean.class,false)))
            throw new IllegalStateException("Antecedentes complementarios exigen ClaveÚnica aprobada, recepción del formulario y almacén multimedia");
    }
    public boolean habilitado(){return enabled;}
}
