package cl.nexbyte.siger.antecedentes;

import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

/**
 * El token de antecedentes viaja en el fragmento (que el navegador no envía) y en el cuerpo del canje; aun así ningún
 * Caddyfile del despliegue habilita registros de acceso: todo bloque {@code log} descarta su salida.
 */
class CaddyRegistrosTest {
    @Test void ningunCaddyfileRegistraAccesos()throws Exception{
        var infra=Path.of("../../infra");
        // La imagen Docker compila y prueba sin infra/ (solo contratos/fixtures): allí se omite; la CI Linux la ejecuta.
        org.junit.jupiter.api.Assumptions.assumeTrue(Files.isDirectory(infra),"infra/ no está en este contexto de compilación");
        List<Path> files;
        try(var stream=Files.walk(infra)){files=stream.filter(p->p.getFileName().toString().startsWith("Caddyfile")).sorted().toList();}
        assertTrue(files.stream().anyMatch(p->p.endsWith(Path.of("ubuntu","Caddyfile.production"))),"Se esperaba el Caddyfile productivo");
        for(var file:files){
            var lines=Files.readAllLines(file);
            for(int i=0;i<lines.size();i++){
                var line=lines.get(i).strip();
                if(!line.equals("log")&&!line.startsWith("log ")&&!line.startsWith("log{"))continue;
                assertTrue(line.endsWith("{"),file+": un log debe declarar su salida");
                int depth=1;boolean discard=false;
                for(int j=i+1;j<lines.size()&&depth>0;j++){
                    var inner=lines.get(j).strip();
                    if(inner.equals("output discard"))discard=true;
                    else if(inner.startsWith("output"))fail(file+": log con salida distinta de discard");
                    depth+=inner.chars().filter(c->c=='{').count()-inner.chars().filter(c->c=='}').count();
                }
                assertTrue(discard,file+": log sin output discard");
            }
            for(var line:lines)assertFalse(line.contains("format console")||line.contains("format json"),file+": formato de registro de acceso");
        }
    }
}
