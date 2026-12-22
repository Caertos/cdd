# CDD — CLI Docker Dashboard

🇬🇧 [Read in English](README.md)

<p align="center">
  <img src="https://img.shields.io/npm/v/cdd-cli?color=blue&label=npm%20package" alt="npm version"/>
  <img src="https://img.shields.io/npm/dt/cdd-cli?color=green&label=downloads" alt="npm downloads"/>
  <a href="https://github.com/Caertos/cdd/actions/workflows/ci.yml"><img src="https://github.com/Caertos/cdd/actions/workflows/ci.yml/badge.svg" alt="tests"/></a>
  <a href="https://deepwiki.com/Caertos/cdd"><img src="https://img.shields.io/badge/DeepWiki-Ask-2f6feb?logo=data%3Aimage%2Fpng%3Bbase64%2CiVBORw0KGgoAAAANSUhEUgAAACwAAAAyCAMAAAAQhsnYAAAAG1BMVEX%2F%2F%2F8qbs0qbc4pbc4ewZsdwpwdwZwYleEXluKUtKvnAAAAAXRSTlMAQObYZgAAAQtJREFUSMfVltsSwiAMRLlsoP%2F%2FxQICDSS0dPRB91HPbDZhZ9QYTdZsy7qkTdS7Ir9ru4kz1jn7H7C%2Fh22%2Fq1NgEM2z%2FRyiwqCQRFrMQYUNVRCDB99sHJjUyf7MQBzGBPdgdbcrWLTh6zAaHO5htLviFq4EGYxsmNogzEZjXh4rUiZ%2FGtn6MFZJSf0i4M1sbcScsuDQ%2BwxhfCHIlYTicRUDNKBZqwXBh7zRpKicuZ%2BORvZtvn6UjDO2eDccGDuXo3DjmjtDUIukwWdHt%2BBF%2BT%2BAYztQ3IAzFNmQCTbHUvM55lcRY4wo%2F%2FnVoWwgyt83UuB8bb2sKrxS%2FEH49uf4gTHH494fgwdoia5%2B%2BgJ3fRfe3V5gGAAAAABJRU5ErkJggg%3D%3D" alt="Ask DeepWiki"/>
</p>

> **Un dashboard de Docker para la terminal — monitorea, gestiona y crea contenedores sin salir del teclado.**

---

## 🎉 Novedades en v5.0

**La interfaz se organiza en vistas, dentro de un marco que nunca desaparece.**

- **Tres pestañas bajo la cabecera:** Contenedores, Proyectos e Imágenes. `Tab` / `Shift+Tab` cambian entre ellas y `1`, `2`, `3` van directo a una. La v5.0 introdujo el marco y las pestañas; Proyectos ya es una vista real (ver [Proyectos](#proyectos)) e Imágenes sigue siendo un marcador.
- **Nada reemplaza ya la pantalla.** El asistente de creación y los logs se abren dentro de la vista, con la cabecera, las pestañas y las teclas a la vista.
- **Cada vista conserva su estado.** Cambia de pestaña y vuelve: la selección, el filtro y el orden siguen como los dejaste.
- **Tus teclas son las mismas.** Cada acción conserva su tecla y actúa en Contenedores; ver [Vistas](#vistas).
- **Los terminales pequeños siguen funcionando.** Con menos de 20 filas desaparecen el pie y el margen, y se conservan la cabecera, las pestañas y las teclas.

**Requiere Node 22 o superior** (`ink` 8 y `chalk` 6 lo necesitan).

Las notas de versiones anteriores se guardan en [`CHANGELOG.md`](CHANGELOG.md).

---

## Características

- 🐳 Vista en vivo de todos los contenedores Docker con estadísticas de CPU/memoria
- 🔄 Auto-refresco cada pocos segundos — siempre actualizado
- ⌨️ Acciones controladas por teclado: iniciar, detener, reiniciar, ver logs, eliminar
- 🗂️ Vistas — pestañas Contenedores, Proyectos e Imágenes; Proyectos agrupa los contenedores por proyecto de Docker Compose y encuentra archivos Compose en la carpeta actual, y la cabecera y las pestañas siempre están visibles
- 📦 **Proyectos** — contenedores agrupados por proyecto de Docker Compose, más archivos Compose encontrados en la carpeta actual y en los directorios de trabajo conocidos; resumen de estado, plegado y acciones en grupo (`I`, `P`, `R`); Imágenes sigue siendo un marcador
- 🐳 **Proyectos Compose** — `U` levantar, `D` bajar, `R` reiniciar y `B` reconstruir en una cabecera de proyecto, mostrando siempre el comando exacto, con volúmenes conservados, salida saneada en vivo y cancelación con `Ctrl+C`; Docker Compose es opcional
- 🎨 **Veredictos de salud** — running, starting, stopped, crashed, crash-loop, restarting o unhealthy, leídos de los propios datos de Docker
- ⚪ Detenido vs caído — un contenedor que paraste tú se ve gris; el rojo se reserva para fallos reales
- 🔍 **Explica por qué falló** — un panel con la causa probable y las últimas líneas del log, sin que tengas que pedirlo
- 🔧 **Arreglo en una tecla** — `F` recrea el contenedor con la corrección aplicada, en una revisión que muestra exactamente qué cambió
- 🤝 **"No lo reconozco"** — cuando ninguna regla encaja, CDD lo dice en vez de adivinar, y muestra la evidencia
- ✨ **Asistente de creación interactivo** — configuración paso a paso con perfiles curados y búsqueda en Hub
- 🪵 Streaming de logs en tiempo real para el contenedor seleccionado
- 🐛 Panel de debug en vivo activable con la tecla `D`
- 🚨 **Manejo inteligente de conexión** — pantalla de error clara con sugerencias accionables cuando Docker no es accesible

---

## Instalación global

```bash
npm install -g cdd-cli
cdd
```

---

## Inicio rápido (local)

```bash
git clone https://github.com/caertos/cdd.git
cd cdd
pnpm install
pnpm run build
node dist/index.js
```

Para usar como comando global durante el desarrollo:

```bash
pnpm link --global
cdd
```

---

## Uso

Usa `↑` / `↓` para navegar por los contenedores. El **HUD** en la parte inferior muestra las teclas disponibles para el contexto actual. Presiona `?` para ayuda completa.

### Vistas

Bajo la cabecera hay tres pestañas, siempre visibles: **Contenedores**, **Proyectos** e **Imágenes**. Proyectos agrupa tus contenedores por proyecto de Docker Compose, encuentra archivos Compose en la carpeta actual y en los directorios de trabajo conocidos, y puede operarlos con Docker Compose; Imágenes sigue siendo un marcador. Cada acción conserva su tecla (`C` crear, `L` logs…); las acciones de contenedor también funcionan sobre proyectos (ver [Proyectos](#proyectos)).

| Tecla              | Acción                                            |
| ------------------ | ------------------------------------------------- |
| `Tab` / `Shift+Tab` | Vista siguiente / anterior                       |
| `1` `2` `3`        | Ir directo a Contenedores / Proyectos / Imágenes  |
| `?` `Q`            | Ayuda y salir, en todas las vistas                |

El asistente de creación, la ayuda y los logs se abren dentro de la vista, con la cabecera y las pestañas a la vista (`Tab` dentro del asistente sigue buscando en Docker Hub o insertando una variable de entorno; no cambia de vista). En un terminal de menos de 20 filas se quitan el pie y el margen interior; la cabecera, las pestañas y las teclas se conservan. Al cambiar de vista y volver, la selección, el filtro y el orden siguen como los dejaste.

### Proyectos

Proyectos tiene dos fuentes:

- **Proyectos con contenedores** — agrupados por proyecto de Docker Compose desde las etiquetas que escribe Compose (`com.docker.compose.project` y `com.docker.compose.service`). Los contenedores sin etiquetas de proyecto aparecen bajo **Loose** al final.
- **Archivos Compose en disco** — encontrados solo en el directorio donde se inició CDD (`process.cwd()`) y en los `working_dir` conocidos (de las etiquetas de contenedores y de proyectos recordados durante la sesión). CDD no rastrea el disco ni los subdirectorios. Aparecen bajo **In this folder** como `never started` con `compose.yaml · 4 services defined`; si el YAML o una variable están rotos, el proyecto se sigue mostrando con su error de Compose. La búsqueda se ejecuta al entrar en la vista y después de cada comando, nunca en el refresco de 3 segundos.

Cada cabecera de proyecto muestra su estado y cuántos contenedores están en marcha:

| Símbolo | Estado | Significado |
| ------- | ------ | ----------- |
| `●` verde | En marcha | Todos los contenedores están corriendo |
| `◐` amarillo | Parcial | Algunos contenedores corren y otros no |
| `●` rojo | Con fallos | Al menos un contenedor falla; el resumen nombra el servicio o servicios que fallan |
| `○` gris | Detenido | Ningún contenedor está corriendo |
| `◇` gris | Nunca levantado | Proyecto Compose encontrado en disco sin contenedores creados todavía |

El resumen dice `3 of 3 running`, `1 of 3 running · db failed` o `stopped` (`never started` para un proyecto de disco). Los servicios muestran el nombre del servicio de Compose (`db`) en lugar del nombre completo del contenedor. El plegado de cada proyecto se conserva entre refrescos.

| Tecla | Acción |
| ----- | ------ |
| `↑` / `↓` | Navegar cabeceras de proyecto y filas de servicio como una sola lista |
| `Enter` / `→` | Plegar o desplegar el proyecto seleccionado |
| `I` | Arrancar los contenedores parados de la selección |
| `P` | Detener los contenedores en marcha de la selección |
| `U` | Levantar el proyecto seleccionado: `docker compose up -d` |
| `D` | Bajar el proyecto seleccionado: `docker compose down` |
| `R` | Reiniciar el proyecto seleccionado (`docker compose restart`), o el contenedor/lote seleccionado si no es una cabecera |
| `B` | Reconstruir el proyecto seleccionado: `docker compose build --no-cache` y después `docker compose up -d --force-recreate` |
| `L` | Ver los logs del servicio seleccionado |

`I` y `P` actúan sobre todo el proyecto cuando hay una cabecera de proyecto seleccionada, y solo sobre ese contenedor cuando hay una fila de servicio o un contenedor suelto seleccionado. Solo se toman los contenedores en un estado accionable. El lote se ejecuta de uno en uno con progreso visible; un fallo no detiene al resto y al final se nombran los contenedores que fallaron. Solo se ejecuta un lote a la vez.

`U`, `D`, `R` y `B` actúan sobre una cabecera de proyecto cuando CDD puede resolver el proyecto a un comando de Compose. Sobre una fila de servicio o suelta `R` reinicia ese contenedor y `U`, `D` y `B` no se ofrecen. Arrancar contenedores con `I` solo arranca los que ya existen; no los recrea a partir del archivo YAML.

**Toda acción de Compose muestra primero el comando exacto.** CDD muestra siempre el comando que va a ejecutar (los dos comandos en `B`) y espera `Enter` para ejecutarlo o `Esc` para cancelar. `D` y `B` avisan explícitamente de que los volúmenes se conservan y no se tocan. CDD nunca usa `-v`, `--volumes`, `--remove-orphans`, `--rmi` ni `builder prune`. Si `build` en `B` falla o se cancela, `up` no se ejecuta y los contenedores que estaban en marcha siguen como estaban.

**Identidad del proyecto.** Para un proyecto con contenedores, CDD usa la identidad que Compose escribió en las etiquetas: el nombre crudo `-p`, todas las rutas de `com.docker.compose.project.config_files` con `-f` en su orden, `working_dir` como directorio de trabajo y `--env-file` cuando existe la etiqueta `com.docker.compose.project.environment_file`. Para un proyecto encontrado en disco, CDD usa la precedencia de archivos de Compose (`compose.yaml`, `compose.yml`, `docker-compose.yaml`, `docker-compose.yml`); si existe un override (`compose.override.yml`, `compose.override.yaml`, `docker-compose.override.yml`, `docker-compose.override.yaml`), se carga automáticamente como segundo `-f`. Los nombres de archivo personalizados recordados de las etiquetas siguen disponibles tras `down` durante la sesión, y dos proyectos con nombres `-p` distintos que comparten un archivo siguen siendo independientes. Las etiquetas son datos no confiables: el nombre del proyecto debe ser seguro y cada ruta absoluta y existente; la salida se sanea antes de llegar a la terminal.

**Panel de salida en vivo.** Mientras un comando corre, su salida se muestra en vivo y saneada (`COMPOSE_ANSI=never`, `COMPOSE_PROGRESS=plain`) en un panel cuyo buffer está acotado por los mismos límites de retención que el visor de logs (`CDD_LOG_BUFFER_BYTES`, `CDD_LOG_MAX_LINES`) y avisa cuando se descartaron líneas anteriores. Los errores largos se reparten en varias filas y conservan visible la parte útil; el marco no supera la terminal a 80x24 ni 80x15, incluida la confirmación de `B` con rutas largas. Solo se ejecuta un proceso de Compose a la vez y ningún lote corre mientras está en marcha. Al terminar un comando la vista se actualiza automáticamente.

**Cancelar y salir.** `Ctrl+C` (o `Esc`) con un comando en marcha lo cancela sin cerrar CDD: CDD envía `SIGTERM` a todo el grupo de procesos y `SIGKILL` tras un periodo de gracia, y avisa de que el proyecto puede quedar a medias. Salir con `q`, `SIGTERM` o `SIGHUP` no deja procesos huérfanos.

**Docker Compose es opcional.** Si el plugin de Compose no está disponible, o un proyecto de etiquetas no tiene un archivo compose accesible, `U`, `D` y `B` no aparecen, `R` en la cabecera del proyecto conserva el reinicio por lotes de contenedores y la vista explica por qué con el enlace de instalación (`docs.docker.com/compose/install`). El resto de CDD funciona igual.

### Lista de Contenedores

| Tecla     | Acción                                                      |
| --------- | ----------------------------------------------------------- |
| `↑` / `↓` | Navegar la lista de contenedores                            |
| `I`       | Iniciar el contenedor seleccionado                          |
| `P`       | Detener el contenedor seleccionado                          |
| `R`       | Reiniciar el contenedor seleccionado                        |
| `C`       | Abrir el asistente de creación                              |
| `F`       | **Arreglar** — recrear con el diagnóstico aplicado (solo aparece cuando hay arreglo) |
| `L`       | Ver logs del contenedor seleccionado en tiempo real         |
| `S`       | Abrir shell interactivo dentro del contenedor seleccionado  |
| `E`       | Eliminar el contenedor seleccionado — requiere confirmación |
| `D`       | Activar/desactivar panel de debug en vivo                   |
| `Q`       | Salir                                                       |
| `U`       | **Actualizar CDD** — solo aparece cuando hay versión nueva en npm |
| `?`       | Mostrar la ayuda de la pantalla actual                      |

Tras crear el reemplazo con `F`, `y` borra el contenedor que falló y `n` lo conserva. Esas dos teclas solo existen mientras la pregunta está en pantalla.

### Pantalla de Conexión

| Tecla     | Acción                                                |
| --------- | ----------------------------------------------------- |
| `S`       | Iniciar Docker (solo cuando CDD sabe cómo)            |
| `R`       | Reintentar la carga de contenedores al instante       |
| `Q`       | Salir de CDD (sin confirmación)                       |
| —         | Reintento automático cada 5 segundos (cuenta atrás)   |

### Iniciar Docker desde la pantalla de conexión

Cuando Docker no es accesible, CDD comprueba si sabe cómo iniciarlo. Si lo sabe, aparece la tecla `S` y te guía para lanzar Docker sin salir de la terminal.

- **Windows** — CDD encuentra Docker Desktop en sus ubicaciones de instalación estándar y lo inicia directamente, sin contraseña. Es la plataforma principal.
- **macOS** — abre Docker Desktop con `open -a Docker`.
- **Linux (rootless)** — inicia el servicio de usuario (`systemctl --user start docker`) sin contraseña.
- **Linux (servicio del sistema)** — cede la terminal a `sudo systemctl start docker` para que escribas tu contraseña.

Después de iniciarlo, CDD espera a que el daemon responda y recarga tus contenedores automáticamente. En Windows, un arranque lento suele significar que el motor WSL2 todavía se está inicializando; CDD ofrece seguir esperando.

`S` solo aparece cuando CDD sabe cómo iniciar Docker, y CDD nunca ofrece detener Docker.

### Asistente de Creación

Se abre dentro de la vista Contenedores: la cabecera y las pestañas siguen a la vista.

| Tecla     | Acción                                          |
| --------- | ----------------------------------------------- |
| `Enter`   | Confirmar y continuar al siguiente paso (o crear en revisión) |
| `Esc`     | Volver un paso atrás (o cancelar en paso 0)     |
| `Tab`     | Buscar en Docker Hub (paso 0) o insertar env    |
| `↑` / `↓` | Navegar sugerencias                             |
| `Ctrl+G`  | Generar un secreto fuerte (paso 3)              |
| `Ctrl+R`  | Alternar visibilidad de secretos (paso 3)       |
| `1`–`4`   | Editar un campo desde la pantalla de revisión   |
| `?`       | Mostrar panel de ayuda                          |

### Visor de Logs

El log se abre en la zona de contenido, en lugar de la lista; la cabecera, las pestañas y las teclas siguen a la vista. Al desplazarse hacia arriba se pausa el seguimiento (la cabecera lo indica y cuenta las líneas que llegan mientras tanto); `End` vuelve a la última línea y reanuda el seguimiento.

| Tecla             | Acción                                              |
| ----------------- | --------------------------------------------------- |
| `↑` / `↓`         | Desplazar una línea                                |
| `PgUp` / `PgDn`   | Desplazar una página                               |
| `Home` / `End`    | Primera línea / última línea (y reanudar seguimiento) |
| `Ctrl+U`          | Cargar líneas anteriores (si el inicio del log no está cargado) |
| `f`               | Activar/desactivar auto-follow                     |
| `/`               | Buscar: las coincidencias se resaltan y se cuentan  |
| `n` / `N`         | Siguiente / coincidencia anterior                   |
| `Ctrl+F`          | Mostrar solo las líneas coincidentes (alternar)     |
| `Enter` / `Esc`   | En el campo de búsqueda: mantener la búsqueda / limpiarla |
| `Esc` / `Q`       | Cerrar visor de logs                                |
| `?`               | Mostrar panel de ayuda                              |

### Confirmación

| Tecla | Acción                  |
| ----- | ----------------------- |
| `y`   | Confirmar la acción     |
| `n`   | Cancelar la acción      |

---

## Actualizaciones

Al arrancar, CDD comprueba el registro de npm en segundo plano si hay una versión nueva — como mucho una vez al día, con un tiempo de espera de 3 segundos y sin más datos que el manifiesto público de la versión. Si la hay, la cabecera la muestra junto a la versión (`v4.11.1 · ↑ v4.12.0 [U]`) y `U` ejecuta el comando de instalación del gestor de paquetes con el que se instaló CDD (npm, pnpm, yarn o bun) tras preguntar. ¿Lo ejecutas con npx o desde una copia del repositorio? CDD muestra el comando en lugar de ejecutarlo.

Desactiva la comprobación con `CDD_NO_UPDATE_CHECK=1` o `NO_UPDATE_NOTIFIER=1`.

---

## El Panel de Diagnóstico

Cuando el contenedor seleccionado está fallando, CDD lo explica. No tienes que pulsar nada.

**Aparece solo cuando hay algo que decir.** Un contenedor que paraste tú, o uno que todavía está arrancando, no recibe panel: no hay nada que explicar y ese espacio está mejor reservado.

**Siempre tiene las mismas tres partes**, en este orden:

1. **Qué pasó** — a partir del veredicto de salud. Siempre está.
2. **Causa probable** — del catálogo de reglas. Puede faltar, y cuando falta el panel lo dice.
3. **Últimas líneas** — las últimas cinco líneas de su log. Es justo lo que ibas a ir a mirar.

### Cuando CDD no lo sabe

```
  Likely cause:
    I don't recognise it. This is the last thing the container
    said before it died:
```

Esto es el principio 5 del proyecto y no se negocia. Una causa plausible pero equivocada cuesta más confianza de la que construyen diez aciertos — y "no lo sé, pero aquí está la evidencia" sigue siendo útil, porque te ahorra abrir el visor de logs.

### Las reglas

| Regla | Se reconoce por | Qué ofrece |
|---|---|---|
| Falta la contraseña de Postgres | `superuser password is not specified` | Recrear con `POSTGRES_PASSWORD` |
| Falta la contraseña de MySQL / MariaDB | `you need to specify one of MYSQL_ROOT_PASSWORD` | Recrear con la variable |
| Falta la EULA de SQL Server | `ACCEPT_EULA` en el log | Recrear con `ACCEPT_EULA=Y` |
| Puerto de host ocupado | `port is already allocated` / `address already in use` | Recrear con otro puerto libre |
| La imagen no trae comando | `no command specified` | Explica; sin arreglo automático |
| Sin memoria | `OOMKilled` en los propios datos de Docker | Explica; sugiere subir el límite |
| Permiso denegado en un volumen | `permission denied` sobre una ruta | Explica; sin arreglo automático |
| Ejecutable no encontrado | `executable file not found in $PATH` | Explica |
| Salida limpia inmediata | Código 0 en menos de 2 segundos | Explica que la imagen terminó su trabajo y no es un servicio |
| Conexión rechazada | `connection refused` | Explica; puede faltar una red compartida |

Son **datos**, no código: un array de reglas con prioridad. Una regla solo dispara con evidencia que CDD leyó de verdad — una línea de log o un dato del inspect. Añadir una es añadir un elemento a una lista y un caso a su fichero de test.

### Recrear con la corrección

`F` abre el asistente ya relleno y **ya en el paso de revisión**, porque lo interesante de revisar es el diff, no el nombre de la imagen:

```
[4] Env    POSTGRES_PASSWORD=(empty)  ↑ changed by CDD
           POSTGRES_DB=app
```

- **Nada se aplica a tus espaldas.** El arreglo pasa por la revisión y tú lo confirmas.
- **El contenedor que falló conserva su nombre**, así que el reemplazo se llama `mi-basedatos-2`.
- **El campo de env del asistente viene filtrado.** Docker mezcla las variables de la imagen en las del contenedor, así que `PATH`, `LANG` y `PG_VERSION` llenarían el formulario. CDD resta las propias de la imagen antes de mostrar las tuyas.
- **Los secretos empiezan enmascarados**, siempre, aunque los hayas revelado en un asistente anterior.
- **Cuando el arreglo necesita un valor que solo tienes tú** — una contraseña — la tecla dice *"Recreate and set POSTGRES_PASSWORD"* y la revisión avisa de que la variable está puesta pero vacía. CDD no inventa contraseñas.

### Dos límites que conviene conocer

- Recrear arrastra imagen, nombre, puertos y variables. **No** arrastra `Cmd`, `Entrypoint`, volúmenes, redes ni política de reinicio: el asistente no tiene campos para ellos.
- El campo de env se separa por comas y Docker permite comas dentro del valor. Una variable con coma se parte. El perfil de `kafka` ya trae una.

---

## El Asistente de Creación

Presiona `C` desde el dashboard para abrir el asistente. Un **HUD sensible al contexto** en la parte inferior siempre muestra qué teclas están activas en cada paso — sin adivinar.

### Paso 0 — Imagen

Escribe para filtrar entre **20 perfiles offline curados** (postgres, redis, nginx, node, mysql, mongo, python, golang y más). Los resultados aparecen al instante.

Presiona **`Tab`** en cualquier momento para buscar en Docker Hub en vivo. Un indicador `[searching Docker Hub...]` confirma que la búsqueda está en curso. Usa `↑` / `↓` para navegar las sugerencias y `Enter` para seleccionar.

**Tags inteligentes por defecto:** al seleccionar un perfil de imagen se aplica automáticamente un tag conocido y funcional — `postgres:17-alpine`, `redis:7-alpine`, `nginx:1.27-alpine`, etc. Sin más contenedores que fallan en silencio por un `:latest` desactualizado.

### Paso 1 — Nombre del contenedor

Texto libre. Dale a tu contenedor un nombre memorable.

### Paso 2 — Mapeo de puertos

Ingresa un mapeo de puertos en formato `HOST:CONTENEDOR`, por ejemplo `8080:80`, `5432:5432`. Deja en blanco para omitir.

### Paso 3 — Variables de entorno

Ingresa pares `CLAVE=VALOR` de a uno. Las **sugerencias contextuales** muestran variables recomendadas para la imagen seleccionada:

| Imagen               | Variables sugeridas                                        |
| -------------------- | ---------------------------------------------------------- |
| postgres             | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`        |
| mysql                | `MYSQL_ROOT_PASSWORD`, `MYSQL_DATABASE`                    |
| redis                | _(sin variables requeridas)_                               |
| mongo                | `MONGO_INITDB_ROOT_USERNAME`, `MONGO_INITDB_ROOT_PASSWORD` |
| node / nginx / otros | Variables de runtime comunes según corresponda             |

**Las variables secretas** (`PASSWORD`, `SECRET`, `TOKEN`, `API_KEY`, etc.) se enmascaran automáticamente mientras escribes. Usa `Ctrl+R` para revelarlas temporalmente, o `Ctrl+G` para generar una contraseña fuerte con una sola tecla.

Presiona `Enter` en una línea vacía para terminar y crear el contenedor.

---


## Shell Interactivo

Presiona `S` desde el dashboard con un contenedor en ejecución seleccionado. CDD hará lo siguiente:

1. Detectará el shell disponible dentro del contenedor (`bash` o `sh`)
2. Abrirá una sesión de terminal interactiva completa
3. Te dejará en el shell del contenedor

Desde ahí puedes ejecutar cualquier comando — `psql` para PostgreSQL, `python3` para Python, `node` para Node.js, `redis-cli` para Redis, etc.

Escribe `exit` o presiona `Ctrl+D` para salir del shell y volver al dashboard de CDD.

---

## Requisitos

- Node.js >= 22
- Docker instalado y ejecutándose (CDD se conecta al socket local de Docker)
- Opcional: el [plugin de Docker Compose](https://docs.docker.com/compose/install) — solo se necesita para operar proyectos (`U` levantar, `D` bajar, `R` reiniciar, `B` reconstruir) y para descubrir archivos Compose en disco. Sin él, el resto de CDD funciona igual y las teclas de Compose se ocultan con una explicación.

---

## Desarrollo

```bash
pnpm install
pnpm run build        # compila src/ → dist/
node dist/index.js   # ejecuta desde la salida compilada
```

Vuelve a ejecutar `pnpm run build` después de cualquier cambio en el código fuente. Usa `pnpm link --global` para probar el comando global `cdd` localmente.

---

## Tests

```bash
pnpm test
```

Los tests están en `test/` y cubren helpers, servicios y hooks.

---

## Logging

Por defecto CDD muestra mensajes `info`, `warn` y `error`. Para diagnósticos más detallados:

```bash
CDD_LOG_LEVEL=debug cdd
```

Presiona `D` dentro del dashboard para activar el panel de debug en vivo. Presiona `D` nuevamente para ocultarlo.

Para capturar los logs en un archivo:

```bash
CDD_LOG_LEVEL=debug cdd > cdd-debug.log 2>&1
```

### Límites del visor de logs

El visor guarda lo que recibe en un buffer con un techo de memoria, y siempre dice cuándo ha tenido que tirar líneas. Dos variables cambian el techo:

| Variable | Por defecto | Significado |
| --- | --- | --- |
| `CDD_LOG_BUFFER_BYTES` | `16777216` (16 MB) | Memoria que puede usar el buffer, en bytes |
| `CDD_LOG_MAX_LINES` | `100000` | Segunda red de seguridad, en líneas |

```bash
CDD_LOG_BUFFER_BYTES=1048576 cdd
```

Un valor que no sea un entero positivo se ignora. Al llegar al techo se descartan las líneas más antiguas y la parte de arriba del visor dice cuántas. Una sola línea de más de 1 MB se corta y se marca.

---

## Solución de problemas

- **¿No ves contenedores?** Si Docker está ejecutándose pero no hay contenedores, puede que no tengas ninguno ejecutándose o creado. Presiona `C` para crear uno. Si Docker no es accesible, CDD ahora muestra una pantalla de error clara con instrucciones para solucionarlo.
- **¿Error de conexión con Docker?** CDD mostrará "Can't reach Docker" con pasos específicos para resolverlo. Presiona `R` para reintentar después de solucionar el problema, espera la cuenta atrás en vivo o presiona `Q` para salir.
- **¿Faltan las teclas de Compose (`U`, `D`, `B`)?** CDD necesita el plugin de Docker Compose para operar proyectos y descubrir archivos en disco. Instálalo desde `https://docs.docker.com/compose/install`; el resto de CDD sigue funcionando sin él.
- **¿El panel dice "No lo reconozco"?** CDD solo explica lo que su catálogo de reglas reconoce, y prefiere admitirlo antes que adivinar. Las últimas líneas están ahí mismo — presiona `L` para el log completo.
- **¿No aparece `F`?** La tecla solo aparece cuando el diagnóstico trae un arreglo. La mayoría de las causas se explican pero no se pueden reparar (una imagen sin comando, un volumen denegado), y una tecla que abre un asistente sin nada que cambiar sería ruido.
- **`F` dice que no pudo leer la configuración del contenedor?** CDD se niega a recrear un contenedor cuya configuración no pudo leer, en vez de construir uno sin variables — que moriría igual. Presiona `C` para crear uno desde cero.
- **¿Un arreglo dejó un campo de contraseña vacío a propósito?** CDD no inventa contraseñas. Rellénalo en la pantalla de revisión antes de crear, o el contenedor fallará otra vez igual.
- **¿Errores de permisos en Linux/macOS?** Prueba con `sudo cdd` o agrega tu usuario al grupo `docker`.
- **¿Windows?** Ejecuta la terminal como Administrador.
- **¿Falta el directorio `dist/`?** Ejecuta `pnpm run build` — está en `.gitignore` y no se incluye en el repositorio.
- **¿La búsqueda del asistente no funciona?** Verifica tu conexión a internet. Los perfiles offline siempre funcionan sin acceso a la red.

---

## Contribuciones

Consulta [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Licencia

MIT/ISC — ver [`LICENSE`](LICENSE).

---
