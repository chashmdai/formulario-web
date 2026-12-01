# SOLO LABORATORIO (scripts/qa/lab_migracion.py). Funciones comunes de los envoltorios docker y gpg.
# Inertes: ejecutan el binario real con los mismos argumentos, entrada, salida y código, salvo que estén presentes
# a la vez la variable LAB_INYECCION y la marca /run/ddn-lab-herramientas, que solo monta el contenedor de herramientas
# del LAB. Nunca se instalan en producción (no viajan en infra/ de la instalación).
real() {
    nombre=$1
    propio=$(cd "$(dirname "$0")" && pwd -P)
    resto=
    viejo_ifs=$IFS
    IFS=:
    for d in $PATH; do
        [ -n "$d" ] || continue
        [ "$(cd "$d" 2>/dev/null && pwd -P)" = "$propio" ] && continue
        if [ -x "$d/$nombre" ] && [ ! -d "$d/$nombre" ]; then
            IFS=$viejo_ifs
            printf '%s\n' "$d/$nombre"
            return 0
        fi
    done
    IFS=$viejo_ifs
    echo "envoltorio LAB: no se encontró $nombre real" >&2
    return 127
}

inyectar() {
    [ -n "${LAB_INYECCION:-}" ] && [ -f /run/ddn-lab-herramientas ] || return 1
    case ",$LAB_INYECCION," in *",$1,"*) return 0 ;; esac
    return 1
}
