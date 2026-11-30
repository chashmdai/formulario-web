package cl.nexbyte.siger.antecedentes;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** {@code /antecedentes} es la misma aplicación estática; el token viaja en el fragmento y nunca llega al servidor. */
@Controller
public class PaginaAntecedentesController {
    @GetMapping("/antecedentes") String pagina(){return "forward:/index.html";}
}
