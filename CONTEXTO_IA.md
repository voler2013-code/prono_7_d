# Prono 7 días Córdoba — contexto para continuar el trabajo

Documento de traspaso para otra IA (o persona) que siga desarrollando esta web app. Describe qué hace, cómo calcula cada cosa, qué decisiones tomó el usuario y por qué, y qué falta comprobar. Versión de la app al escribir esto: **1.37**.
- **Solapa "Ayer" (v1.37)**: `config.diasAtras` (1) agrega `past_days` a las consultas; `diasAtras()` devuelve los días anteriores y se pintan ANTES de "Resumen" en `#tabs`. Al cargar (tab = resumen) se hace `tabs.scrollLeft = offsetLeft` del botón Resumen, así "Ayer" queda oculto a la izquierda y se revela deslizando a la derecha. `A.dias` toma `C.dias + C.diasAtras` días; la firma del caché incluye `diasAtras`. Son datos de modelo de la última corrida (no observaciones).
- **Novedades / changelog (v1.36)**: `<details>` "Novedades" al pie de index.html (junto a "¿Cómo leer esto?" y "Clave API") con una línea por versión; estilos `.log` en styles.css. Al sumar una versión nueva, agregar su `<li>` arriba.
- **Cambio brusco acotado a la franja (v1.35)**: los avisos de "cambio brusco" de viento en la línea "Viento" ahora solo se buscan dentro de `U.vientoVentana` ([12, 18]) —se exige `h >= vv[0]` y `h+2 <= vv[1]`—, igual que el aviso de aumento general; antes se barría desde las 9 hs.
- **Aviso "aumento general" de viento (v1.34)**: en `resumenDia`, para días que arrancan volables (`vol.length`), se agrega a la línea "Viento". Mira la franja `U.vientoVentana` ([12, 18]) y, por hora, los niveles evaluados de la capa volable (suelo→`zVol`). Un nivel "pasa" si `ws >= e.max * U.vientoSobreFactor` (1,1), usando el `max` propio de cada nivel (se adapta si se cambian los umbrales). Si la mayoría de esos niveles pasa (≥ `floor(N/2)+1`, con N≥2), avisa desde esa hora. Texto: `aumento general (hasta MAX km/h; PICO hs) desde las ARRANQUE hs`, donde MAX = mayor viento medio de un nivel de la capa en la hora de pico, PICO = hora de ese máximo, ARRANQUE = primera hora con mayoría por encima del umbral. Solo viento medio (no racha).
- **Tabla de alto fijo por hora (v1.33)**: `filasFijas(D)` arma una lista fija de niveles (presiones) para toda la jornada de la tarjeta —desde un nivel por encima del techo MÁXIMO del día hasta el más bajo sobre el terreno— y `htmlDetalle(L, a, resumen, ps)` la usa para todas las horas. Así cada hora tiene la misma cantidad de filas y el mismo alto; los niveles por encima del techo de esa hora se muestran en gris (clase `arriba`) con sus datos reales, y la línea del techo (`sep`) se ubica según el techo de la hora. El cartel "Viendo las X hs · N%" se muestra siempre (también a las 15 hs) para que el sondeo no salte al deslizar el dedo.
- **Barrido horario (v1.32)**: en una tarjeta expandida, arrastrar el dedo (o el mouse) horizontalmente sobre la barra horaria anima el detalle: `pointerdown/move` sobre `.timeline .th` detectan la hora bajo el puntero por posición X y `pintarHoraEn()` repinta en el lugar solo el `.det` (tabla + sondeo) y mueve la clase `.sel`, sin rehacer la vista. La barra tiene `touch-action: none` y usa `setPointerCapture`. El toque único sigue igual; el click que sigue a un barrido se ignora por `finBarrido` (ventana 600 ms).
- **% mostrado = promedio 13–15 hs (v1.31)**: el número grande de la tarjeta, los chips del Resumen y el orden del ranking usan `pctProm(an)` = promedio del % de las horas de `C.horasPct` (`[13, 14, 15]`). El detalle (tabla, resumen del día, sondeo, techo, confianza) sigue siendo el de `horaRef` (15 hs), y la barra horaria muestra el % de cada hora. Los títulos "Próximos N días" y el del día ya no llevan "· 15 hs".
- **Despegue con viento de superficie (v1.30)**: la altura más baja configurada (el despegue) se evalúa con el viento a 10 m (`H.sup.wd`/`H.sup.ws`), no con el nivel de presión de esa altura; usa igual su `max` y sus `dirs`. Las alturas de arriba (calidad "viento en altura") siguen con su nivel de presión. En el `base` eval `p` es `null` y `z` es la elevación, así que su punto va en la fila «suelo», que ya mostraba el viento de 10 m: ahora el punto y el texto coinciden.
- **Navegación**: al abrir un día desde el Resumen se agrega una entrada al historial (`history.pushState`); entre días se reemplaza. El botón "atrás" del navegador o del teléfono, estando en un día, vuelve al Resumen; en el Resumen sale de la app como siempre.

---

## 1. Qué es

Web app estática (HTML + CSS + JavaScript, sin servidor ni compilación) que pronostica **qué tan volable es cada día en parapente** en 6 lugares de las sierras de Córdoba y San Luis (Argentina), para hoy y los 6 días siguientes. Corre en el navegador del celular y se publica gratis en GitHub Pages.

- Hora de referencia: **15 hs** (UTC−3). Ahí se calcula el % de cada lugar.
- Evolución del día: de **9 a 18 hs**, hora por hora.
- Datos: **Open-Meteo**, 7 modelos globales combinados por **mediana**.
- Origen: un script Python del usuario (`prono_termico3.py`) que consultaba Open-Meteo, interpolaba niveles faltantes, calculaba medianas y dibujaba un sondeo ASCII. La app reemplaza y amplía esa lógica.

## 2. Usuario y forma de trabajo

- Piloto de parapente de Córdoba. Escribe en castellano rioplatense. **Responder siempre en castellano.**
- Prefiere textos cortos y concretos, valores únicos (no rangos), lectura fácil en el celular.
- Cuando escribe "no programes", quiere solo análisis o propuesta. Muchas veces pide primero una maqueta gráfica antes de aprobar un cambio visual.
- **Edita `config.js` él mismo.** Cuando avisa que lo cambió, hay que copiar su versión en la copia de trabajo y no pisarla en entregas posteriores.
- Compara la app con **SkySight** (skysight.io) para calibrar.
- Sube los archivos a GitHub desde el celular. Tuvo problemas con nombres duplicados (`app(1).js`), por eso cada entrega:
  1. sube el número de versión en `index.html` (texto "versión X.Y" al pie y `?v=X.Y` en los `<script>`/`<link>` para forzar descarga nueva);
  2. indica qué archivos cambiaron y que verifique la versión al pie.

## 3. Archivos

| Archivo | Contenido |
|---|---|
| `index.html` | Estructura: encabezado fijo (título, estado, botón Actualizar, solapas), `<main id="vista">`, pie con ayuda ("¿Cómo leer esto?"), campo "Clave API" y versión. Título: "Prono 7 días Córdoba". |
| `styles.css` | Diseño móvil, modo claro/oscuro, tarjetas compactas (la idea es ver un lugar entero con su sondeo sin scroll en ~390 px de ancho). Hay bloques agregados al final que pisan reglas anteriores (orden importa). |
| `config.js` | **Toda la configuración editable**: lugares, niveles de viento, sectores útiles, máximos, techo mínimo, pesos y umbrales. |
| `app.js` | Lógica y pantalla, en una sola IIFE. Expone `PT` (funciones puras) y `module.exports` para probar en Node; la parte de pantalla solo corre si existe `document`. |
| `README.md` | Pasos para publicar en GitHub Pages. |

## 4. Lugares (config actual)

Coordenadas, techo mínimo (en hPa) y niveles de viento evaluados. Velocidades en km/h. Las presiones son solo internas: en pantalla siempre se muestran **metros** (altura geopotencial del día), nunca hPa.

| Lugar | Lat, Lon | Techo mín. | Niveles: hPa (máx km/h) direcciones útiles |
|---|---|---|---|
| Merlo | -32.369, -64.947 | 800 | 850 (15) NO ONO O OSO · 825 (21) N NNO NO ONO O OSO · 800 (21) NNE N NNO NO ONO O OSO |
| N.Paula | -31.738, -64.924 | 800 | 850 (15) NNO NO ONO O OSO · 825 (18) N NNO NO ONO O OSO · 800 (18) NNE N NNO NO ONO O OSO SO |
| Pedernera | -31.606, -64.687 | 800 | 850 (17) ENE E ESE SE · 825 (18) NNE NE ENE E ESE SE · 800 (18) N NNE NE ENE E ESE SE SSE |
| V.Alpina | -31.969, -64.824 | 800 | 850 (17) ENE E ESE SE · 825 (18) NNE NE ENE E ESE SE · 800 (18) N NNE NE ENE E ESE SE SSE |
| S.Jorge | -31.318, -64.350 | 850 | 950 (17) E ESE SE · 925 (20) NNE NE ENE E ESE SE SSE · 900 (20) N..S · 850 (20) N..S |
| C.Corral | -30.966, -64.586 | 800 | 900 (17) NNO NO ONO O · 850 (20) NNE N NNO NO ONO O · 825 (20) NE NNE N NNO NO ONO O OSO · 800 (20) ENE NE NNE N NNO NO ONO O OSO |

El **nivel más bajo** de cada lugar es el **despegue**. Rosa de 16 puntos en castellano: N NNE NE ENE E ESE SE SSE S SSO SO OSO O ONO NO NNO (O = oeste).

## 5. Descarga de datos

- **Una petición por modelo**, con los 6 lugares (lat/lon separados por comas) y 7 días (`forecast_days=7`), `timezone=America/Argentina/Buenos_Aires`, `wind_speed_unit=kmh`. Tres descargas en paralelo, con barra de progreso por modelo.
- Modelos: `icon_seamless`, `gfs_seamless`, `meteofrance_seamless`, `ecmwf_ifs025`, `ukmo_seamless`, `gem_seamless`, `cma_grapes_global`.
- Variables por nivel (1000 a 500 hPa, cada 25 hPa): temperatura, humedad relativa, velocidad y dirección del viento, altura geopotencial y nubosidad por nivel. Niveles altos (450 a 200 hPa, `nivelesAltos`): T, HR, altura y viento, para el gráfico completo del sondeo. En superficie: T y HR a 2 m, viento y rachas a 10 m, precipitación, nubes bajas/medias/altas, CAPE.
- Si un modelo responde 400 (variable no disponible), se reintenta con un set **reducido** (niveles estándar, sin CAPE ni nubes por nivel).
- **Consulta extra** chica por modelo: `sensible_heat_flux`, `shortwave_radiation` (térmica), `boundary_layer_height` (techo), `convective_inhibition` (CIN: "tapa" de las térmicas), `lifted_index` (tormentas), `weather_code` (niebla, llovizna, tormenta), `precipitation_probability` y `cloud_cover` (cielo cubierto). Si falla, se prueba con radiación + nubosidad + código; si falla también, se ignora.
- **Esperas**: API paga 15 s hasta que el servidor empieza a responder (si no, pasa a la gratuita), gratuita 20 s con un reintento si hay tiempo; una vez que responde, hasta 30 s más para terminar de bajar (las respuestas de GEM son grandes; antes eso daba "error 200"); tope 60 s por modelo; consulta extra 10 s. Con 5 de 7 modelos se muestra un **adelanto** y se completa al terminar.
- **API paga primero**: `customer-api.open-meteo.com` + `&apikey=`. Si falla (error, 429, sin respuesta), ese modelo se pide a `api.open-meteo.com`. Si la clave es rechazada (401/403), se deja de intentar la paga en esa sesión. La clave **no está en el repo**: el usuario la carga desde el pie de la app y queda en `localStorage` (`pronoTermico:apikey`). Razón: GitHub Pages gratis exige repo público y la clave quedaría expuesta. `config.apiKey` existe pero está vacío a propósito. El pie muestra "API paga", "API gratis" o "API paga n/7".
- **Próxima actualización recomendada**: se leen los metadatos `https://api.open-meteo.com/data/{dominio}/static/meta.json` (no cuentan para el límite). Por modelo: `last_run_availability_time + update_interval_seconds + 10 min`. Se muestra el horario en que ya se actualizaron 5 de 7 modelos: "Datos de 14:09hs · Próx. actual. recom.: 17:40hs". Si los metadatos no llegan, se muestra solo "Datos de …".
- **Caché**: los datos procesados se guardan en `localStorage` (`pronoTermico:v6`) 2 horas. Si cambian coordenadas, niveles o modelos (firma), se descarga de nuevo. Los puntajes se recalculan siempre al abrir, así que cambiar umbrales o pesos no obliga a descargar.

## 6. Procesamiento meteorológico

### 6.1 Perfil por modelo y medianas
1. Por modelo y hora: perfil de 21 niveles. Si falta la altura geopotencial de un nivel, se interpola en ln(p) (o atmósfera estándar como último recurso).
2. Niveles faltantes de T, HR, viento (componentes u/v y velocidad) y nubes: **interpolación lineal en altura** entre niveles válidos del mismo modelo (sin extrapolar). Igual que el script original.
3. Punto de rocío con **Magnus** (a = 17,62; b = 243,12) desde T y HR.
4. **Mediana entre modelos** de cada variable y nivel.
5. **Dirección del viento**: mediana de cada componente (u, v) y dirección reconstruida. Así ENE + E + ESE da E y 350° + 10° da N (una mediana común daría valores absurdos). La velocidad mostrada es la mediana de las velocidades.

### 6.2 Alturas
- Suelo = elevación de Open-Meteo para las coordenadas (DEM).
- Cada nivel se muestra con su **altura geopotencial mediana del día**, redondeada a 100 m.
- Los niveles configurados se evalúan **siempre**, aunque el terreno de las coordenadas quede más alto (la presión manda). En ese caso la tarjeta muestra "Terreno X m > despegue Y m".
- En la tabla se ocultan las filas que, redondeadas, coinciden con el suelo o quedan por debajo (solo visual; se siguen evaluando). Si la fila oculta es el nivel del despegue, su punto de color pasa a la fila del suelo. En los avisos, la altura del despegue nunca se muestra por debajo del suelo.

### 6.3 Techo, base de nube y altura volable (`metodoTecho: "experto"`)
Con el **perfil mediano**:
- **Tope térmico**: la T a 2 m sube enfriándose 9,8 °C/km hasta quedar más fría que el ambiente. Respaldo: capa de mezcla (desde el primer nivel sobre el suelo, mientras la T baje ≥ 7 °C/km); se usa la más alta de las dos. Luego se **promedia con la capa límite** mediana de los modelos (`boundary_layer_height`, sobre el suelo) si existe (`usarCapaLimite`).
- **Base de cúmulos (LCL)**: suelo + 125 m × (T − Td) a 2 m.
- **Techo = el más bajo de los dos.** Si es la base de cúmulos se rotula "**Base nube**"; si no, "**Techo**" (térmica azul).
- **Suavizado**: mediana de la hora anterior, la actual y la siguiente (evita saltos tipo 4.000 → 1.500 → 4.000 m).
- **Altura volable**: donde la térmica (velocidad del aire) baja de 0,9 m/s, el criterio de SkySight (175 ft/min).
- Queda disponible el método anterior del usuario (`metodoTecho: "rocio"`): primer mínimo de T − Td subiendo desde el suelo (GFS), validado si arriba T − Td vuelve a subir ≥ 2 °C en 800 m. Se abandonó porque saltaba entre horas.

### 6.4 Sondeo (sí/no, solo GFS)
- Puntos GFS desde **200 m sobre el suelo** (`sondeoDesdeSuelo`, desde v1.26; antes incluía el punto de 2 m, cuyo calentamiento superficial inclinaba la recta) hasta el techo. **Regresión lineal** de T y Td contra altura. Con menos de 2 puntos en ese tramo, el sondeo no aprueba.
- Aprueba si la T baja más de **5,71 °C/km** y el Td baja menos de **4,47 °C/km**.
- Son exactamente los umbrales del usuario (pendiente T entre −1400 y 0; pendiente DP entre 0 y 1900, en m/°C sobre valores "normalizados" = valor + 0,5 °C por cada 100 m) traducidos a física. Se cambió de promediar pendientes por tramo a una regresión porque los tramos con diferencia casi nula daban pendientes enormes (ej. 3123) e inestables.
- Pulgar: 👍 cumple las dos, 🤏 cumple una, 👎 ninguna (para el puntaje sigue siendo sí/no).
- "Descenso prom. temp. capa útil" (solo informativo): mediana de las pendientes de T de los 7 modelos, también desde 200 m sobre el suelo hasta el techo. Desde v1.27 aparece al inicio de la frase "Sondeo:" del Resumen del día como "(-0,9°C/100m)", valor de las 15 hs.
- Ya no se muestra ningún título ni texto encima del gráfico (el usuario lo pidió). El descenso de T (mediana entre modelos) se sigue calculando.
- El **gráfico** usa el perfil mediano de todos los modelos (no GFS). Los 2/3 izquierdos: inclinado tipo skew‑T simple, isotermas cada 5 °C, hasta 5.500 m, con la línea del aire del suelo subiendo, sin líneas de techo. El 1/3 derecho: perfil completo sin inclinar hasta 10 km (niveles altos), con una franja que marca la zona del detalle. En el borde derecho de cada panel, flechas de dirección del viento (hacia donde sopla) en todas las alturas disponibles; si dos quedan a menos de 11 px, se dibuja una sola.

### 6.5 Térmica (`metodoTermica: "deardorff"`)
- **w\* de Deardorff** = (g/T · H/(ρ·cp) · zi)^(1/3); H = flujo de calor sensible (si no hay o es incoherente, 35% de la radiación solar); zi = techo − suelo; ρ por altura del suelo.
- Perfil vertical: crece en el primer 10% de la capa, pleno hasta el 80% y baja hasta 0 en el techo. Núcleo = w\* × `factorNucleo` (0,9, calibrado contra SkySight).
- La tabla muestra la **velocidad del aire** (como SkySight), no el ascenso neto. Con `termicaMostrar: "neta"` resta 1,1 m/s de caída del parapente.
- Fórmula alternativa (la del script original): Predelli, `5,6·√((1,1^(Td_térmica − Td) − 1)/1,1^(T − Td))` con Td_térmica = Td a 2 m − 1,8 °C/km. Se abandonó porque mide contraste de humedad, no flotación ni sol: en una capa bien mezclada da ~0 y no depende del techo.

## 7. Puntaje 0–100% (cada hora; el del lugar es a las 15 hs)

**% = Calidad del día × Llave de despegue**

**Llave de despegue (0 a 1)**: el peor de:
- dirección en el despegue: dentro de las útiles = 1, fuera = 0;
- velocidad en el despegue: 1 hasta el máximo, baja lineal hasta 0 en 1,5 × máximo;
- racha en el suelo: < 30 km/h = 1, ≥ 30 = 0;
- lluvia acumulada (h−3, h+3], es decir 12–18 hs para las 15: < 5 mm = 1, baja lineal hasta 0 en 10 mm.

**Calidad (suma ponderada)**: viento en altura 30 · nubes 30 · sondeo 20 · techo 20.
- Viento en altura: promedio de los niveles configurados por encima del despegue y por debajo del techo; dirección fuera de las útiles = 0 (sin tolerancia por sectores, decisión del usuario), velocidad igual que en el despegue.
- Techo: 1 si llega al techo mínimo (altura geopotencial del nivel configurado); si no, proporcional entre suelo y mínimo.
- Nubes: bajas < 60%, medias < 70%, altas < 80% (pesos internos 0,5/0,3/0,2: bajas pesan más); por encima, lineal hasta 0 en 100%. **Sin tolerancia especial para cúmulos** (decisión del usuario).
- **Cielo cubierto**: si la nubosidad total (`cloud_cover`, o la mayor de las tres capas) es ≥ 95%, el % se multiplica por 0,49 (queda por debajo de 50%).
- Sondeo: 1 o 0.

Pulgares en pantalla: Despegue, Viento, Sondeo, Techo, Nubes, Lluvia (👍 ≥ 0,9; 🤏 ≥ 0,5; 👎 menos).

**Confianza** (aparte del %): alta/media/baja según cantidad de modelos y dispersión de dirección y velocidad en el despegue.

## 8. Pantalla

- **Encabezado fijo**: título, "Datos de HH:MMhs · Próx. actual. recom.: HH:MMhs", botón Actualizar, solapas (Resumen, Hoy, Mañana, Jue 26…).
- **Resumen**: una fila por día con los lugares ordenados por % (chips de color). Tocar un día abre la solapa; tocar un lugar abre el día y baja a su tarjeta con un destello.
- **Solapa del día**: tarjetas ordenadas por %. Cada tarjeta:
  - cuadro con el %, nombre y en la misma línea "Base nube/Techo: X · Altura volable: Y · confianza · n modelos";
  - barra horaria 9–18 con el % de cada hora (tocar una hora cambia la tabla y el sondeo a esa hora);
  - pulgares por parámetro;
  - tabla de 7 columnas: Altura · Viento (km/h, unidad en el título) · Temp · **Hum** (humedad relativa) · Dir (letras + flecha hacia donde sopla) · **Nubes** (% por nivel, fondo gris según cobertura) · **Term.** (m/s, solo hasta el techo). Muestra hasta el techo más un nivel arriba; línea verde "Base nube: X · Altura volable: Y"; fila del suelo con racha ("10 km/h r 22"); punto de color en los niveles evaluados;
  - **Resumen del día** (un solo bloque; palabra principal en negrita; solo frases que aporten; máximo 7, se omiten primero nubes menores y cambios de viento chicos). Orden:
    1. **Ventana volable** (horas ≥ 50%) + "planificá el vuelo entre X y Y hs" (tramo con térmica ≥ 1,5 m/s, sin riesgo de tormenta ni lluvia), o "Sin ventana volable";
    2. **Viento despegue** (no útil hasta X hs) / **Cambio viento despegue** (pasa a … fuera de las útiles, o sube a X km/h);
    3. **Viento**: cambio brusco (≥ 10 km/h o ≥ 45° en 2 h). El análisis de cizalladura se quitó en v1.28;
    4. **Sondeo**: arranque de térmicas (≥ 0,9 m/s); con CIN ≥ 40 J/kg, "débiles e intermitentes hasta ~X hs"; tramo y fuerza (≥ 1,5 m/s); "turbulentas" si ≥ 3 m/s con viento en altura ≥ 25 km/h; "capa poco inestable" si falla la pendiente de T;
    5. **Techo**: evolución de la altura volable ("sube de X (h) a Y (h)", "baja a … a las …");
    6. **Nubes**: niebla (código 45/48), cúmulos desde X hs, "nublado/cubierto desde X hs (nubes medias 72% ~5.600 m)";
    7. **Lluvia acum.** 13-17hs: 5,1 mm (llovizna/chaparrones, prob. X%). Probabilidad de Open-Meteo o, si no hay, % de modelos con ≥ 0,2 mm;
    8. **Tormentas**: riesgo con CAPE ≥ 1000 y lifted index ≤ −2 (o código de tormenta); la palabra sale de la probabilidad (% de modelos): < 30% "aisladas", 30–59% "posibles", ≥ 60% "probables". Se escribe "CAPE 1540" (sin unidades ni separador). Con CIN fuerte baja el riesgo. Si solo hay CAPE alto: **Sobredesarrollo**: cúmulos congestus (desde v1.29; antes "nubes de evolución");
    9. **Entrada de Sur**: en 2–3 h el viento a 10 m pasa a S/SSO/SO, la T baja ≥ 3 °C y el viento sube ≥ 10 km/h o las rachas llegan a ≥ 30 km/h.
  - Ya no se muestran el párrafo "15 hs" (está en la tabla), el aviso "Terreno … > despegue …" ni el texto sobre el gráfico del sondeo.
  - Lugares con menos de 50%: plegados, con un párrafo breve: "**No volable:** las 2 causas que más restan. **Aprovechable:** mejor tramo con % ≥ 30 (o "Nada aprovechable")", y botón "Ver detalle".
- **Pie**: "¿Cómo leer esto?" (ayuda breve), "Clave API", versión y API usada.
- **Lugares extra** (al fondo del Resumen): hasta 4, guardados solo en el teléfono (`localStorage`, clave `pronoTermico:extras`). Se cargan con coordenadas o un link de Google Maps (se extraen `@lat,lon`, `!3d…!4d…`, `q=`/`ll=`, `/place/lat,lon`; los links cortos maps.app.goo.gl no se pueden leer desde el navegador). Formulario con los mismos parámetros que los fijos: nombre, techo mínimo y filas de viento (altura en metros de una lista que por dentro es presión, máximo km/h y direcciones útiles en una rosa de 16 puntos); sugiere la altura de despegue con la elevación del terreno (API de elevación de Open-Meteo) y permite copiar parámetros de otro lugar. Se pueden editar, eliminar (con confirmación) y exportar/importar como `prono-extras.json`. Al agregar o cambiar coordenadas/alturas se vuelve a descargar todo; al eliminar o cambiar solo máximos/direcciones, solo se recalcula. En el Resumen llevan la marca "extra". Los fijos siguen en `config.js` (`LUGARES_FIJOS`); `C.lugares` = fijos + extras.

## 9. Pruebas y calibración

- Todo se probó con **datos simulados** (generador propio y Chrome headless con las peticiones interceptadas). El usuario ya usa la app con datos reales en GitHub Pages (usuario `voler2013-code`).
- Comparación real con SkySight (Pedernera, 25/11, 15 hs): térmica de la app ~2,1 m/s de aire contra 1,8–2,0 de SkySight (de ahí `factorNucleo` 0,9); la base de nube de la app daba ~300–400 m más alta (rocío de superficie más bajo en la mediana). Pendiente confirmar con más días.
- **Sin comprobar con el servidor real**: qué modelos entregan `sensible_heat_flux`, `boundary_layer_height`, `convective_inhibition`, `lifted_index`, `weather_code` y `precipitation_probability` en Argentina, y el signo/unidades del CIN (se usa el valor absoluto); si los niveles 450–200 hPa vienen en todos los modelos; si los `meta.json` de próxima actualización son accesibles desde el navegador (CORS) y los dominios son correctos; el comportamiento real de la API paga.

## 10. Ideas pendientes o mencionadas

- Actualización automática solo cuando salieron corridas nuevas (usando los metadatos) en lugar de cada 2 horas.
- Aviso "Hay modelos nuevos" junto al botón Actualizar.
- Corregir la base de nube con un margen fijo si sigue dando más alta que SkySight.
- Calibrar los umbrales nuevos del resumen (CIN, tormentas, Sur) con días reales.
- Lluvia después de las 18 hs no se ve (solo se guardan las horas 9–18 para el análisis).
