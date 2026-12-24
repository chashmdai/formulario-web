package cl.nexbyte.siger.robustez;

import cl.nexbyte.siger.formulario.*;
import java.nio.file.Path;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.json.JsonMapper;
import static cl.nexbyte.siger.formulario.IdentificacionCiudadana.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Ingresos simultáneos desde orígenes distintos. La depuración de contadores no puede hacer que un ciudadano espere por el
 * contador de otro: en MySQL (ROBUST_DB_URL) un DELETE sin índice dentro de la misma transacción producía interbloqueos.
 */
class ConcurrenciaRecorridosTest {
    @TempDir Path directory;private BaseJdbc db;
    private volatile Instant now=Instant.parse("2026-12-24T12:10:00Z");
    private final Clock clock=new Clock(){public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId z){return this;}public Instant instant(){return now;}};
    private RecorridosJdbc service;
    @BeforeEach void setup(){
        db=TestDatabase.open(directory);limpiar();
        service=new RecorridosJdbc(db,JsonMapper.builder().build(),r->{throw new AssertionError("Sin proveedor");},r->false,clock,new byte[32],"ADULTO_LAB_1","NNA_LAB_1");
    }
    private void limpiar(){db.sql.update("DELETE FROM citizen_person");db.sql.update("DELETE FROM citizen_journey");db.sql.update("DELETE FROM citizen_abuse_bucket");}
    @AfterEach void close(){if(db!=null){limpiar();db.close();}}
    private void iniciar(String address){service.iniciar(Tipo.NNA,false,"NNA_LAB_1","a".repeat(64),address);}

    @Test void iniciosSimultaneosDeOrigenesDistintosNoSeInterfieren()throws Exception{
        int origins=8,rounds=10;
        for(int i=0;i<origins;i++)iniciar("198.51.100."+i);
        var failures=new ConcurrentLinkedQueue<String>();
        try(var pool=Executors.newFixedThreadPool(origins)){
            for(int r=0;r<rounds;r++){
                var gate=new CyclicBarrier(origins);var tasks=new ArrayList<Future<?>>();
                for(int i=0;i<origins;i++){var address="198.51.100."+i;tasks.add(pool.submit(()->{gate.await();try{iniciar(address);}catch(RuntimeException e){failures.add(e.getClass().getSimpleName());}return null;}));}
                for(var t:tasks)t.get(30,TimeUnit.SECONDS);
            }
        }
        assertEquals(List.of(),List.copyOf(failures));
        assertEquals(origins*(rounds+1),db.sql.queryForObject("SELECT COUNT(*) FROM citizen_journey",Integer.class));
    }

    @Test void contadoresAntiguosSeDepuranYLaCuotaVigenteSeConserva(){
        for(int i=0;i<5;i++)iniciar("203.0.113."+i);
        now=now.plus(Duration.ofHours(26));
        for(int i=0;i<12;i++)iniciar("203.0.113.9");
        assertEquals(1,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_abuse_bucket",Integer.class),"Solo queda el origen vigente");
        assertEquals(429,assertThrows(FalloTecnico.class,()->iniciar("203.0.113.9")).status);
        iniciar("203.0.113.10");
    }
}
