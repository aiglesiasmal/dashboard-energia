# La luz en cifras

Dashboard estático con el precio de la electricidad, la demanda y el mix de generación en España, a partir de datos oficiales.

- **Precios:** precio medio diario del mercado mayorista (OMIE) y de la tarifa regulada PVPC (Red Eléctrica), últimos 90 días.
- **Mix:** parte de la electricidad generada cada mes por tecnología (Eurostat) y porcentaje renovable (Red Eléctrica).
- **Demanda:** consumo mensual de electricidad (Red Eléctrica).

Es una web sin servidor ni cookies: HTML, CSS y JavaScript que leen los JSON de `data/` y dibujan los gráficos con [Chart.js](https://www.chartjs.org) 4.6.3 (CDN de jsDelivr).

## Fuentes de datos

Los datos se obtienen de los ficheros abiertos de [¿Cómo va España?](https://comovaespana.es/datos-abiertos/), que reúne series oficiales con su fuente:

| Serie | Fuente original | Licencia |
|---|---|---|
| Precio del mercado diario | OMIE | CC BY 4.0 (¿Cómo va España?) |
| PVPC, demanda, generación y % renovable | Red Eléctrica (REData) | Uso informativo y no comercial, citando a Red Eléctrica, sin alterar su sentido e indicando la fecha de actualización ([aviso legal](https://www.ree.es/es/aviso-legal)) |
| Mix por tecnología | Eurostat (`nrg_cb_pem`) | CC BY 4.0 (¿Cómo va España?) |

Cada serie, con su enlace y fecha de actualización, aparece también en la sección «Fuentes y licencias» de la propia web.

## Actualizar los datos

Los JSON de `data/` los genera el script `fetch_energia.py` del proyecto del que sale esta web (no incluido en este repositorio). Con un token personal de la API de ESIOS (Red Eléctrica), el script usa además la demanda y los precios diarios de ESIOS.

## Licencias

- **Código** (HTML, CSS y JavaScript): MIT, ver [`LICENSE`](LICENSE).
- **Fuente tipográfica:** [Archivo](https://github.com/Omnibus-Type/Archivo) de Omnibus-Type, SIL Open Font License 1.1, ver [`fonts/OFL.txt`](fonts/OFL.txt).
- **Datos:** conservan la licencia de su fuente (tabla anterior). La licencia MIT no se aplica a los datos.
