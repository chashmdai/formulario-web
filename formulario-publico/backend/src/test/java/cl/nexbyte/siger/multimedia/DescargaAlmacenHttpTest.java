package cl.nexbyte.siger.multimedia;

import cl.nexbyte.siger.config.OrigenCliente;
import cl.nexbyte.siger.robustez.FalloTecnico;
import jakarta.servlet.http.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
import javax.net.ssl.*;
import org.apache.catalina.startup.Tomcat;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.env.MockEnvironment;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Tomcat y {@link AlmacenPrivado} reales. La escritura no bloqueante continúa en el hilo que el contenedor elija, distinto
 * del que abrió el original: el cliente debe recibir el archivo completo y el recorrido quedar libre para el mantenimiento.
 */
class DescargaAlmacenHttpTest {
    private static final int TAMANIO=24*1024*1024+7;
    @TempDir Path temp;
    private AlmacenPrivado store;private Tomcat tomcat;private int port;private final UUID journey=UUID.randomUUID();
    private byte[] huella;private Path original;private SSLSocketFactory seguro;private final Set<String> hilos=ConcurrentHashMap.newKeySet();

    @BeforeEach void preparar()throws Exception{
        store=new AlmacenPrivado(temp.resolve("archivos"),()->1L<<40);
        var id=UUID.randomUUID();var bytes=new byte[TAMANIO];new Random(7).nextBytes(bytes);
        huella=MessageDigest.getInstance("SHA-256").digest(bytes);
        var part=store.temporal();Files.write(part,bytes);store.publicar(part,store.original(id));original=store.original(id);
    }
    private void iniciar(boolean tls)throws Exception{
        var env=new MockEnvironment().withProperty("formulario.transferencias.plazo-siger","PT30S");
        var transferencias=new TransferenciaPrivada(new CuposTransferencia(env,new OrigenCliente(env)));
        tomcat=new Tomcat();tomcat.setBaseDir(temp.toString());tomcat.setPort(0);
        var connector=tomcat.getConnector();connector.setProperty("address","127.0.0.1");connector.setProperty("socket.txBufSize","16384");
        if(tls)tls(connector);
        var context=tomcat.addContext("",temp.toString());
        var servlet=Tomcat.addServlet(context,"descarga",new HttpServlet(){
            @Override protected void doGet(HttpServletRequest req,HttpServletResponse res)throws IOException{
                transferencias.enviarIntegracion(new RecursoPrivado("original.bin",TAMANIO,HexFormat.of().formatHex(huella),"application/octet-stream",()->{
                    var in=store.abrir(journey,original);
                    return new FilterInputStream(in){@Override public int read(byte[] b,int off,int len)throws IOException{hilos.add(Thread.currentThread().getName());return super.read(b,off,len);}};
                }),req,res);
            }
        });
        servlet.setAsyncSupported(true);context.addServletMappingDecoded("/*","descarga");
        tomcat.start();port=connector.getLocalPort();
    }
    @AfterEach void detener()throws Exception{if(tomcat!=null){tomcat.stop();tomcat.destroy();}store.close();}

    /** Como en producción: la aplicación termina TLS detrás de Caddy. Certificado efímero de la prueba. */
    private void tls(org.apache.catalina.connector.Connector connector)throws Exception{
        var keys=temp.resolve("tls.p12");
        var p=new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin","keytool").toString(),"-genkeypair","-alias","tls","-keyalg","EC","-dname","CN=localhost","-startdate","-1d","-validity","3",
            "-storetype","PKCS12","-keystore",keys.toString(),"-storepass","prueba-efimera").redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
        assertEquals(0,p.waitFor());
        var host=new org.apache.tomcat.util.net.SSLHostConfig();var cert=new org.apache.tomcat.util.net.SSLHostConfigCertificate(host,org.apache.tomcat.util.net.SSLHostConfigCertificate.Type.EC);
        cert.setCertificateKeystoreFile(keys.toString());cert.setCertificateKeystorePassword("prueba-efimera");cert.setCertificateKeystoreType("PKCS12");host.addCertificate(cert);
        connector.setScheme("https");connector.setSecure(true);connector.setProperty("SSLEnabled","true");connector.addSslHostConfig(host);
        var trust=KeyStore.getInstance("PKCS12");try(var in=Files.newInputStream(keys)){trust.load(in,"prueba-efimera".toCharArray());}
        var only=KeyStore.getInstance("PKCS12");only.load(null,null);only.setCertificateEntry("tls",trust.getCertificate("tls"));
        var factory=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());factory.init(only);
        var context=SSLContext.getInstance("TLS");context.init(null,factory.getTrustManagers(),null);seguro=context.getSocketFactory();
    }
    private Socket pedir()throws IOException{
        var plain=new Socket();plain.setReceiveBufferSize(8192);plain.connect(new InetSocketAddress("127.0.0.1",port));
        var s=seguro==null?plain:seguro.createSocket(plain,"localhost",port,true);s.setSoTimeout(10000);
        s.getOutputStream().write("GET /x HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));return s;
    }
    private static void cabeceras(InputStream in)throws IOException{
        int state=0,b;while(state<4&&(b=in.read())!=-1)state=b==(state%2==0?'\r':'\n')?state+1:b=='\r'?1:0;assertEquals(4,state);
    }
    private void esperar(BooleanSupplier condition)throws Exception{
        long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);while(!condition.getAsBoolean()&&System.nanoTime()<end)Thread.sleep(10);
        assertTrue(condition.getAsBoolean(),"El recorrido no quedó libre");
    }
    private boolean mantenible(){try(var gate=store.mantenimiento(journey)){return gate!=null;}catch(IOException e){throw new UncheckedIOException(e);}}

    @ParameterizedTest(name="tls={0}") @ValueSource(booleans={false,true}) void consumidorLentoRecibeTodoYElRecorridoQuedaLibre(boolean tls)throws Exception{
        iniciar(tls);
        for(int round=0;round<3;round++)try(var s=pedir()){
            var in=s.getInputStream();cabeceras(in);
            var digest=MessageDigest.getInstance("SHA-256");long total=0;int n,reads=0;var b=new byte[8192];
            while((n=in.read(b))!=-1){digest.update(b,0,n);total+=n;if(++reads%256==0)Thread.sleep(2);}
            assertEquals(TAMANIO,total,"Descarga truncada");assertArrayEquals(huella,digest.digest());
        }
        assertTrue(hilos.size()>1,"La prueba debe ejercitar el cambio de hilo del contenedor");
        esperar(this::mantenible);
    }

    @ParameterizedTest(name="tls={0}") @ValueSource(booleans={false,true}) void desconexionAMitadDeCaminoLiberaElRecorrido(boolean tls)throws Exception{
        iniciar(tls);
        for(int round=0;round<3;round++)try(var s=pedir()){
            var in=s.getInputStream();cabeceras(in);in.readNBytes(3*1024*1024);assertFalse(mantenible(),"Una descarga activa protege su recorrido");
        }
        esperar(this::mantenible);
    }
}
