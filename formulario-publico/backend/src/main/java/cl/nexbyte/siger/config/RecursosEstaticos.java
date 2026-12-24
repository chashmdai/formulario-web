package cl.nexbyte.siger.config;

import java.time.Duration;
import java.util.List;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.resource.EncodedResourceResolver;
import org.springframework.web.servlet.resource.PathResourceResolver;

/**
 * Archivos compilados de la interfaz. Todo {@code /assets/**} lleva el hash de su contenido en el nombre: puede quedar
 * en el navegador de la persona sin volver a pedirse, y se entrega con la variante .br que dejó la compilación.
 * El HTML, la API y cualquier respuesta con datos conservan {@code no-store}; {@code private} excluye cachés compartidas.
 */
@Configuration
public class RecursosEstaticos implements WebMvcConfigurer {
    /** Solo Brotli: lo aceptan todos los navegadores que ejecutan la interfaz; cualquier otro cliente recibe el original. */
    private static EncodedResourceResolver comprimidos() {
        var resolver=new EncodedResourceResolver();resolver.setContentCodings(List.of("br"));return resolver;
    }
    @Override public void addResourceHandlers(ResourceHandlerRegistry registry) {
        registry.addResourceHandler("/assets/**").addResourceLocations("classpath:/static/assets/")
                .setCacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePrivate().immutable())
                .resourceChain(true).addResolver(comprimidos()).addResolver(new PathResourceResolver());
        registry.addResourceHandler("/index.html").addResourceLocations("classpath:/static/")
                .resourceChain(true).addResolver(comprimidos()).addResolver(new PathResourceResolver());
    }
}
