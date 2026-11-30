package cl.nexbyte.siger.identidad;

import cl.nexbyte.siger.config.OrigenCliente;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.client.endpoint.RestClientAuthorizationCodeTokenResponseClient;
import org.springframework.security.oauth2.client.http.OAuth2ErrorResponseErrorHandler;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestRedirectFilter;
import org.springframework.security.oauth2.client.web.DefaultOAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.http.converter.OAuth2AccessTokenResponseHttpMessageConverter;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.http.converter.FormHttpMessageConverter;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestTemplate;

@Configuration
public class SecurityConfiguration {
    private static final org.slf4j.Logger LOGGER = org.slf4j.LoggerFactory.getLogger(SecurityConfiguration.class);
    public static final String AUTHORIZE = "https://accounts.claveunica.gob.cl/openid/authorize/";
    public static final String TOKEN = "https://accounts.claveunica.gob.cl/openid/token/";
    public static final String USERINFO = "https://accounts.claveunica.gob.cl/openid/userinfo/";
    public static final String ISSUER = "https://accounts.claveunica.gob.cl/openid";
    public static final String JWKS = "https://accounts.claveunica.gob.cl/openid/jwks";

    @Bean
    ClientRegistrationRepository registrations(ClaveUnicaProperties p) {
        if (!p.isHabilitada()) return id -> null;
        var registration = ClientRegistration.withRegistrationId("claveunica")
                .clientName("Defensoría de la Niñez").clientId(p.getClientId()).clientSecret(p.getClientSecret())
                .clientAuthenticationMethod(ClientAuthenticationMethod.CLIENT_SECRET_POST)
                .clientSettings(ClientRegistration.ClientSettings.builder().requireProofKey(false).build())
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri(p.getRedirectUri().toString()).scope("openid", "run", "name")
                .authorizationUri(AUTHORIZE).tokenUri(TOKEN).userInfoUri(USERINFO)
                .userNameAttributeName("sub").issuerUri(ISSUER).jwkSetUri(JWKS).build();
        return new InMemoryClientRegistrationRepository(registration);
    }

    static JdkClientHttpRequestFactory requestFactory() {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        var factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(10));
        return factory;
    }

    @Bean
    RestClientAuthorizationCodeTokenResponseClient tokenClient() {
        var client = new RestClientAuthorizationCodeTokenResponseClient();
        client.addParametersConverter(request -> {
            var parameters = new LinkedMultiValueMap<String, String>();
            parameters.add("state", request.getAuthorizationExchange().getAuthorizationRequest().getState());
            return parameters;
        });
        client.setRestClient(RestClient.builder().requestFactory(requestFactory())
                .configureMessageConverters(converters -> converters.disableDefaults()
                        .addCustomConverter(new FormHttpMessageConverter()).addCustomConverter(new OAuth2AccessTokenResponseHttpMessageConverter()))
                .defaultStatusHandler(new OAuth2ErrorResponseErrorHandler()).build());
        return client;
    }

    @Bean
    org.springframework.security.oauth2.jwt.JwtDecoderFactory<ClientRegistration> idTokenDecoderFactory(ClaveUnicaProperties properties) {
        return new ClaveUnicaJwtDecoderFactory(properties);
    }

    @Bean
    ClaveUnicaOidcUserService oidcUserService() {
        var rest = new RestTemplate(requestFactory());
        rest.setErrorHandler(new OAuth2ErrorResponseErrorHandler());
        return new ClaveUnicaOidcUserService(rest);
    }

    @Bean
    AccesoTemporal accesoTemporal(Environment env, org.springframework.beans.factory.ObjectProvider<cl.nexbyte.siger.robustez.ControlesOperacion> controls,
            tools.jackson.databind.json.JsonMapper mapper) {
        return new AccesoTemporal(env, java.time.Clock.systemUTC(), () -> {
            if(!env.getProperty("publico.integracion.habilitada",Boolean.class,false)
                    &&!env.getProperty("publico.recepcion.custodia-durable-autorizada",Boolean.class,false))return false;
            for(String flag:java.util.List.of("publico.recepcion.habilitada","publico.recepcion.aviso-validado","formulario.recepcion.habilitada"))
                if(!env.getProperty(flag,Boolean.class,false))return false;
            var control=controls.getIfAvailable();return control!=null&&control.estado().aceptarNuevos();
        },mapper);
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http, ClientRegistrationRepository registrations,
            RestClientAuthorizationCodeTokenResponseClient tokenClient, ClaveUnicaOidcUserService userService,
            ClaveUnicaProperties properties,Environment environment,AccesoTemporal accesoTemporal,OrigenCliente origenCliente) throws Exception {
        var contextRepository = new HttpSessionSecurityContextRepository();
        if (properties.getEnvironment() == ClaveUnicaProperties.Stage.PRODUCTION) {
            http.redirectToHttps(org.springframework.security.config.Customizer.withDefaults());
        }
        http.authorizeHttpRequests(auth -> auth
                        .requestMatchers("/", "/index.html", "/assets/**", "/favicon.svg", "/favicon.png", "/favicon.ico", "/api/session", "/api/csrf",
                                "/oauth2/authorization/claveunica", "/redirect", "/logout", "/auth/session-expired", "/error").permitAll()
                        .requestMatchers("/api/nna/**").permitAll()
                        .requestMatchers("/api/formulario/**").permitAll()
                        .requestMatchers("/antecedentes", "/api/antecedentes/canje", "/api/antecedentes/estado").permitAll()
                        .requestMatchers("/api/antecedentes/aporte").hasRole("CIUDADANO")
                        .requestMatchers("/api/comunicaciones/**", "/api/comunicaciones", "/api/identidad/atributos").hasRole("CIUDADANO").anyRequest().denyAll())
                .requestCache(cache -> cache.disable())
                .securityContext(context -> context.securityContextRepository(contextRepository))
                .sessionManagement(session -> session.sessionFixation(fixation -> fixation.changeSessionId()))
                .headers(headers -> headers
                        .contentSecurityPolicy(csp -> csp.policyDirectives("default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://accounts.claveunica.gob.cl"))
                        .referrerPolicy(referrer -> referrer.policy(org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER)))
                .exceptionHandling(errors -> errors.authenticationEntryPoint((request, response, exception) -> {
                    response.setStatus(401);
                    response.setCharacterEncoding("UTF-8");
                    response.setContentType("application/problem+json");
                    response.getWriter().write("{\"title\":\"Sesión requerida o expirada\",\"status\":401}");
                }));
        http.addFilterAfter(new AccesoTemporalFilter(accesoTemporal,origenCliente),org.springframework.security.web.csrf.CsrfFilter.class);
        if (properties.isHabilitada()) {
            var resolver = new DefaultOAuth2AuthorizationRequestResolver(registrations, "/oauth2/authorization");
            resolver.setAuthorizationRequestCustomizer(builder -> builder.scopes(new java.util.LinkedHashSet<>(java.util.List.of("openid", "run", "name"))));
            http.oauth2Login(oauth -> oauth.clientRegistrationRepository(registrations)
                        .authorizationEndpoint(authorization -> authorization.authorizationRequestResolver(resolver))
                        .authorizedClientRepository(new DiscardingAuthorizedClientRepository())
                        .redirectionEndpoint(callback -> callback.baseUri("/redirect"))
                        .tokenEndpoint(token -> token.accessTokenResponseClient(tokenClient))
                        .userInfoEndpoint(user -> user.oidcUserService(userService))
                        .successHandler((request, response, authentication) -> {
                            var oidcUser = (OidcUser) authentication.getPrincipal();
                            var identity = IdentidadVerificada.from(oidcUser.getUserInfo().getClaims());
                            var context = SecurityContextHolder.createEmptyContext();
                            var citizen = UsernamePasswordAuthenticationToken.authenticated(identity, null,
                                    java.util.List.of(new SimpleGrantedAuthority("ROLE_CIUDADANO")));
                            citizen.setDetails(EvidenciaAutenticacion.de(identity));
                            context.setAuthentication(citizen);
                            SecurityContextHolder.setContext(context);
                            contextRepository.saveContext(context, request, response);
                            LOGGER.info("CU_AUTHENTICATION_COMPLETED environment={} source=userinfo", properties.getEnvironment());
                            // Aporte de antecedentes: vuelve a /antecedentes si la sesión canjeó un enlace (sin token ni datos en la URL).
                            var started = request.getSession(false);
                            response.sendRedirect(started != null && started.getAttribute(cl.nexbyte.siger.antecedentes.SesionAntecedentes.CANJE) != null
                                    ? properties.getPublicOrigin().resolve("/antecedentes").toString() : properties.getPublicOrigin().toString());
                        })
                        .failureHandler((request, response, exception) -> {
                            String errorCode = exception instanceof org.springframework.security.oauth2.core.OAuth2AuthenticationException error
                                    ? error.getError().getErrorCode() : "authentication_failed";
                            if (errorCode == null || !errorCode.matches("[A-Za-z0-9_-]{1,80}")) errorCode = "authentication_failed";
                            LOGGER.warn("CU_AUTHENTICATION_FAILED environment={} error={}", properties.getEnvironment(), errorCode);
                            if (request.getSession(false) != null) request.getSession(false).invalidate();
                            SecurityContextHolder.clearContext();
                            if (exception instanceof org.springframework.security.oauth2.core.OAuth2AuthenticationException oauthError
                                    && java.util.Set.of("authorization_request_not_found", "invalid_state_parameter")
                                            .contains(oauthError.getError().getErrorCode())) {
                                response.sendRedirect(properties.getPublicOrigin() + "/?auth=failed");
                                return;
                            }
                            // Clean the provider session as well when login/identity validation fails.
                            response.sendRedirect(ProviderLogout.url(properties));
                        }))
                .logout(logout -> logout.logoutUrl("/auth/logout").invalidateHttpSession(true).clearAuthentication(true)
                        .deleteCookies(environment.getProperty("server.servlet.session.cookie.name","SIGERSESSION"))
                        .logoutSuccessHandler((request, response, authentication) -> response.sendRedirect(ProviderLogout.url(properties))))
                .addFilterBefore(new CallbackAvailabilityFilter(properties), OAuth2AuthorizationRequestRedirectFilter.class);
        } else {
            http.addFilterBefore(new CallbackAvailabilityFilter(properties), org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter.class)
                .logout(logout -> logout.logoutUrl("/auth/logout").invalidateHttpSession(true).clearAuthentication(true)
                    .deleteCookies(environment.getProperty("server.servlet.session.cookie.name", "SIGERSESSION"))
                    .logoutSuccessHandler((request, response, authentication) -> response.sendRedirect(properties.getPublicOrigin() + "/?session=closed")));
        }
        return http.build(); // CSRF remains enabled, including logout and authenticated POSTs.
    }
}
