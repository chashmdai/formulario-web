package cl.nexbyte.siger.antecedentes;

import cl.nexbyte.siger.robustez.*;
import java.time.Clock;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;
import org.springframework.core.env.Environment;
import org.springframework.scheduling.annotation.*;
import tools.jackson.databind.json.JsonMapper;

/** Solo con la función encendida y la recepción completa con multimedia; sin estos beans las rutas responden 503. */
@Configuration @Profile("jdbc-reception") @EnableScheduling
@ConditionalOnProperty(name={"formulario.habilitado","formulario.multimedia.habilitada",HabilitacionAntecedentes.PROPIEDAD},havingValue="true")
public class AntecedentesConfiguration {
    @Bean InvitacionesAntecedentes invitacionesAntecedentes(BaseJdbc db,JsonMapper mapper,Environment env)throws java.io.IOException{
        return new InvitacionesAntecedentes(db,mapper,JdbcRecepcionConfiguration.institutionalKeys(mapper,env),Clock.systemUTC());
    }
    @Bean MinimizacionInvitaciones minimizacionInvitaciones(ObjectProvider<InvitacionesAntecedentes> service){return new MinimizacionInvitaciones(service);}
    /** Anula el RUN esperado y el texto solicitado de las invitaciones vencidas; sin registros con datos. */
    public static final class MinimizacionInvitaciones {
        private final ObjectProvider<InvitacionesAntecedentes> service;
        MinimizacionInvitaciones(ObjectProvider<InvitacionesAntecedentes> service){this.service=service;}
        @Scheduled(fixedDelayString="${formulario.antecedentes.minimizacion.intervalo:PT5M}",initialDelayString="${formulario.antecedentes.minimizacion.inicio:PT1M}")
        public void minimizar(){var s=service.getIfAvailable();if(s==null)return;try{s.minimizarVencidas();}catch(org.springframework.dao.DataAccessException retry){/* siguiente ciclo */}}
    }
}
