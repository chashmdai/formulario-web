package cl.nexbyte.siger.robustez;

import cl.nexbyte.siger.formulario.*;
import java.nio.file.Path;
import java.security.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;
import static cl.nexbyte.siger.formulario.IdentificacionCiudadana.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Lo que se confirma a la persona debe poder leerse después. Un sustituto UTF-16 suelto no existe en UTF-8: MySQL lo guarda
 * como «?» y la huella firmada deja de corresponder, por lo que se rechaza antes de custodiar. Datos sintéticos.
 */
class TextoCiudadanoIntegroTest {
    @TempDir Path temp;private BaseJdbc db;private RecorridosJdbc journeys;private RecepcionFormularioJdbc reception;private UUID journey;
    private final JsonMapper mapper=JsonMapper.builder().build();private final String session="a".repeat(64);
    private final Clock clock=Clock.fixed(Instant.parse("2026-12-24T12:00:00Z"),ZoneOffset.UTC);

    @BeforeEach void setup()throws Exception{
        db=TestDatabase.open(temp);limpiar();
        journeys=new RecorridosJdbc(db,mapper,r->{throw new AssertionError("Sin proveedor");},r->false,clock,new byte[32],"ADULTO_LAB_1","NNA_LAB_1");
        var c=new ControlesOperacion(db);c.cambiar(c.estado().revision(),true,true,"NORMAL","PRUEBA_LOCAL");
        var key=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();var ack=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        reception=new RecepcionFormularioJdbc(db,journeys,new AdjuntosFormulario(db,journeys,b->true),mapper,new ValidacionFormulario(new TerritorioFormulario(mapper)),
            "publico",key.getPrivate(),Map.of("publico",key.getPublic()),Map.of("institucion",ack.getPublic()),clock,true,true);
        journey=journeys.iniciar(Tipo.NNA,false,"NNA_LAB_1",session,"127.0.0.1").id();
        journeys.identificar(journey,"presentador-nna",Rol.PRESENTADOR,null,null,session,"127.0.0.1",null);
        journeys.declarar(journey,"presentador-nna",Map.of("primerNombre","NOMBRE","primerApellido","APELLIDO"),session);
    }
    private void limpiar(){for(var t:List.of("citizen_submission","citizen_attachment","citizen_person","citizen_identity_history","citizen_journey","citizen_abuse_bucket"))db.sql.update("DELETE FROM "+t);}
    @AfterEach void close(){if(db!=null){limpiar();db.close();}}
    private DatosFormulario datos(String campo,String valor){
        var c=new HashMap<>(Map.of("nna-region","13","nna-primary-method","unsafe","nna-story","Relato sintético"));c.put(campo,valor);
        return new DatosFormulario(c,List.of(),List.of(),List.of());
    }

    @ParameterizedTest @ValueSource(strings={"nna-story","nna-preferred","nna-contact-instructions"})
    void sustitutoSueltoSeRechazaSinCustodiarYElRecorridoSigueAbierto(String campo){
        for(var roto:List.of("Texto cortado \uD83D","\uDE00 al inicio","\uDE00\uD83D invertido")){
            var id=UUID.randomUUID();
            assertThrows(IllegalArgumentException.class,()->reception.recibir(id,journey,session,datos(campo,roto)));
            assertEquals(0,db.sql.queryForObject("SELECT COUNT(*) FROM citizen_submission",Integer.class));
        }
        assertEquals("BORRADOR",journeys.consultar(journey,session).estado());
        var id=UUID.randomUUID();reception.recibir(id,journey,session,datos(campo,"Texto completo"));
        assertEquals("PENDIENTE_REGISTRO_SIGER",reception.consultar(id,session).estado());
    }

    @Test void todoTextoUnicodeCompletoSobreviveALaCustodiaYSeEntregaIntacto(){
        var story="Ñandú, «él» 😀 👩🏽‍⚖️ 𠮷 é\r\n\tفارسی \uFFFD\u200B fin ";
        var id=UUID.randomUUID();reception.recibir(id,journey,session,datos("nna-story",story));
        assertEquals(story,reception.consultarResumen(id,session).contenido().campos().get("nna-story"));
        var entrega=reception.reclamar(1).getFirst().entrega();
        assertEquals(story,entrega.comunicacion().datos().campos().get("nna-story"));
    }

    @Test void textoDeAntecedentesTampocoAdmiteSustitutosSueltos(){
        for(var roto:List.of("x\uD83D","\uDE00x"))assertFalse(EntregaAntecedentes.textoValido(roto,EntregaAntecedentes.MAX_TEXTO));
        assertTrue(EntregaAntecedentes.textoValido("completo 😀",EntregaAntecedentes.MAX_TEXTO));
    }
}
