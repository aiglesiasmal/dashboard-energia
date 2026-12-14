/* La luz en cifras: lee data/*.json (generados por scripts/fetch_energia.py) y pinta el dashboard. */
(() => {
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const nf = (d = 0) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const MES_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // "2026-11" o "2026-12-11" -> texto
  const fechaCorta = (t) => {
    const [y, m, d] = t.split('-');
    return d ? `${+d} ${MES[+m - 1]}` : `${MES[+m - 1]} ${y.slice(2)}`;
  };
  const fechaLarga = (t) => {
    const [y, m, d] = t.split('-');
    return d ? `${+d} de ${MES_LARGO[+m - 1]} de ${y}` : `${MES_LARGO[+m - 1]} de ${y}`;
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const TEC = {
    'electricidad-eolica': '--eolica', 'electricidad-solar': '--solar', 'electricidad-hidraulica': '--hidraulica',
    'electricidad-nuclear': '--nuclear', 'electricidad-gas': '--gas', 'electricidad-carbon': '--carbon', otras: '--otras',
  };

  async function cargar(nombre) {
    // sin opciones de cache: asi reutiliza la descarga del <link rel="preload"> de index.html
    const r = await fetch(`data/${nombre}.json`);
    if (!r.ok) throw new Error(`${nombre}.json: HTTP ${r.status}`);
    return r.json();
  }

  function delta(actual, anterior, unidadTexto) {
    if (anterior == null || !isFinite(anterior) || anterior === 0) return '';
    const p = ((actual - anterior) / Math.abs(anterior)) * 100;
    if (Math.abs(p) < 0.05) return ` · sin cambios ${unidadTexto}`;
    const signo = p > 0 ? '+' : '';
    return ` · <span class="delta">${signo}${nf(1).format(p)} %</span> ${unidadTexto}`;
  }

  function kpi(id, label, valor, unidad, decimales, meta) {
    document.getElementById(id).innerHTML =
      `<p class="label">${esc(label)}</p>` +
      `<p class="value">${nf(decimales).format(valor)}<small>${esc(unidad)}</small></p>` +
      `<p class="meta">${meta}</p>`;
  }

  // valor del mismo periodo un ano antes (mensual) o del dia anterior (diario)
  function anterior(puntos, i, frecuencia) {
    if (frecuencia === 'mensual') {
      const [y, m] = puntos[i].t.split('-');
      const t = `${+y - 1}-${m}`;
      return puntos.find((p) => p.t === t)?.v;
    }
    return puntos[i - 1]?.v;
  }

  function tabla(el, cols, filas) {
    el.innerHTML = `<table><thead><tr>${cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>` +
      `<tbody>${filas.map((f) => `<tr>${f.map((v, i) => (i ? `<td>${v}</td>` : `<th scope="row">${esc(v)}</th>`)).join('')}</tr>`).join('')}</tbody></table>`;
  }

  function baseOpciones(extra = {}) {
    return {
      responsive: true, maintainAspectRatio: false, animation: reduce ? false : { duration: 400 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom', labels: { boxWidth: 12, boxHeight: 12, color: css('--ink'), font: { family: css('--font'), size: 13 } } },
        tooltip: { titleFont: { family: css('--font') }, bodyFont: { family: css('--font') } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: css('--muted'), font: { family: css('--font'), size: 12 }, maxRotation: 0, autoSkipPadding: 14 } },
        y: { grid: { color: css('--line') }, border: { display: false }, ticks: { color: css('--muted'), font: { family: css('--font'), size: 12 } } },
      },
      ...extra,
    };
  }

  function pintarPrecios(precios) {
    const [mayorista, pvpc] = precios.series;
    const ultimo = (s) => s.puntos.length - 1;
    const iM = ultimo(mayorista), iP = ultimo(pvpc);
    kpi('kpi-precio', 'Precio mayorista', mayorista.puntos[iM].v, '€/MWh', 0,
      `Media del ${fechaLarga(mayorista.puntos[iM].t)}${delta(mayorista.puntos[iM].v, anterior(mayorista.puntos, iM, 'diaria'), 'vs. día anterior')}`);
    kpi('kpi-pvpc', 'Tarifa regulada (PVPC)', pvpc.puntos[iP].v, '€/MWh', 0,
      `Media del ${fechaLarga(pvpc.puntos[iP].t)}${delta(pvpc.puntos[iP].v, anterior(pvpc.puntos, iP, 'diaria'), 'vs. día anterior')}`);

    const ctx = document.getElementById('c-precios');
    const fechas = mayorista.puntos.map((p) => p.t);
    const mapaPvpc = Object.fromEntries(pvpc.puntos.map((p) => [p.t, p.v]));
    const chart = new Chart(ctx, {
      type: 'line',
      data: {
        labels: fechas.map(fechaCorta),
        datasets: [
          { label: 'Mercado mayorista', data: mayorista.puntos.map((p) => p.v), borderColor: css('--accent'), backgroundColor: css('--accent'), borderWidth: 2, pointRadius: 0, tension: 0.25 },
          { label: 'PVPC', data: fechas.map((t) => mapaPvpc[t] ?? null), borderColor: css('--gas'), backgroundColor: css('--gas'), borderWidth: 2, pointRadius: 0, tension: 0.25 },
        ],
      },
      options: baseOpciones({ plugins: { ...baseOpciones().plugins, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${nf(1).format(c.parsed.y)} €/MWh` } } } }),
    });
    const completo = { labels: chart.data.labels.slice(), d0: chart.data.datasets[0].data.slice(), d1: chart.data.datasets[1].data.slice() };
    const filtrar = (dias) => {
      const n = Math.min(dias, completo.labels.length);
      chart.data.labels = completo.labels.slice(-n);
      chart.data.datasets[0].data = completo.d0.slice(-n);
      chart.data.datasets[1].data = completo.d1.slice(-n);
      chart.update();
      ctx.setAttribute('aria-label', `Precio diario del mercado mayorista y del PVPC en los últimos ${n} días. Último dato: mayorista ${nf(0).format(completo.d0.at(-1))} €/MWh y PVPC ${nf(0).format(completo.d1.at(-1))} €/MWh.`);
    };
    document.querySelectorAll('input[name="periodo"]').forEach((r) => r.addEventListener('change', () => filtrar(+r.value)));
    filtrar(90);
    tabla(document.getElementById('t-precios'), ['Día', 'Mayorista (€/MWh)', 'PVPC (€/MWh)'],
      fechas.slice().reverse().map((t) => [fechaLarga(t), nf(1).format(mayorista.puntos.find((p) => p.t === t).v), mapaPvpc[t] != null ? nf(1).format(mapaPvpc[t]) : 's/d']));
  }

  function pintarMix(mix) {
    const tec = mix.series.filter((s) => TEC[s.id]);
    const renov = mix.series.find((s) => s.id === 'generacion-renovable-ree');
    const iR = renov.puntos.length - 1;
    kpi('kpi-renovable', 'Electricidad renovable', renov.puntos[iR].v, '%', 1,
      `${fechaLarga(renov.puntos[iR].t)}, Red Eléctrica${delta(renov.puntos[iR].v, anterior(renov.puntos, iR, 'mensual'), 'vs. hace un año')}`);

    const meses = tec.find((s) => s.id === 'otras').puntos.map((p) => p.t);
    const valor = (s, t) => s.puntos.find((p) => p.t === t)?.v ?? null;
    const provisional = new Set(tec.flatMap((s) => s.provisional || []));
    new Chart(document.getElementById('c-mix'), {
      type: 'bar',
      data: {
        labels: meses.map((t) => fechaCorta(t) + (provisional.has(t) ? '*' : '')),
        datasets: tec.map((s) => ({ label: s.nombre, data: meses.map((t) => valor(s, t)), backgroundColor: css(TEC[s.id]), borderWidth: 0, barPercentage: 0.86, categoryPercentage: 0.9 })),
      },
      options: baseOpciones({
        scales: {
          ...baseOpciones().scales,
          x: { ...baseOpciones().scales.x, stacked: true },
          y: { ...baseOpciones().scales.y, stacked: true, max: 100, ticks: { ...baseOpciones().scales.y.ticks, callback: (v) => `${v} %` } },
        },
        plugins: { ...baseOpciones().plugins, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${nf(1).format(c.parsed.y)} %` } } },
      }),
    });
    const ult = meses.at(-1);
    const resumen = tec.map((s) => `${s.nombre} ${nf(1).format(valor(s, ult))} %`).join(', ');
    document.getElementById('c-mix').setAttribute('aria-label', `Mix de generación por mes. En ${fechaLarga(ult)}: ${resumen}.`);
    if (provisional.size) document.getElementById('mix-explain').textContent += ' El asterisco (*) indica que Eurostat aún considera provisional algún valor de ese mes, sobre todo el de la solar.';
    tabla(document.getElementById('t-mix'), ['Mes', ...tec.map((s) => `${s.nombre} (%)`)],
      meses.slice().reverse().map((t) => [fechaLarga(t) + (provisional.has(t) ? ' (provisional)' : ''), ...tec.map((s) => { const v = valor(s, t); return v == null ? 's/d' : nf(1).format(v); })]));
  }

  function pintarDemanda(demanda) {
    const s = demanda.series[0];
    const mensual = s.frecuencia === 'mensual';
    const i = s.puntos.length - 1;
    const u = s.unidad;
    kpi('kpi-demanda', mensual ? 'Consumo de electricidad' : 'Demanda peninsular', s.puntos[i].v, u, 0,
      `${mensual ? fechaLarga(s.puntos[i].t) : 'Media del ' + fechaLarga(s.puntos[i].t)}${delta(s.puntos[i].v, anterior(s.puntos, i, s.frecuencia), mensual ? 'vs. hace un año' : 'vs. día anterior')}`);
    document.getElementById('demanda-explain').textContent = mensual
      ? `Electricidad consumida cada mes en España, en gigavatios hora (${u}), según Red Eléctrica.`
      : `Demanda media diaria del sistema peninsular, en megavatios (${u}), según Red Eléctrica (ESIOS).`;
    new Chart(document.getElementById('c-demanda'), {
      type: mensual ? 'bar' : 'line',
      data: {
        labels: s.puntos.map((p) => fechaCorta(p.t)),
        datasets: [{ label: s.nombre, data: s.puntos.map((p) => p.v), backgroundColor: css('--serie-real'), borderColor: css('--serie-real'), borderWidth: mensual ? 0 : 2, pointRadius: 0, tension: 0.25, barPercentage: 0.8 }],
      },
      options: baseOpciones({
        plugins: { ...baseOpciones().plugins, legend: { display: false }, tooltip: { callbacks: { label: (c) => `${nf(0).format(c.parsed.y)} ${u}` } } },
      }),
    });
    document.getElementById('c-demanda').setAttribute('aria-label', `${s.nombre}. Último dato, ${fechaLarga(s.puntos[i].t)}: ${nf(0).format(s.puntos[i].v)} ${u}.`);
    tabla(document.getElementById('t-demanda'), [mensual ? 'Mes' : 'Día', `${s.nombre} (${u})`],
      s.puntos.slice().reverse().map((p) => [fechaLarga(p.t), nf(0).format(p.v)]));
  }

  // Cursor vertical de 1 px en la posicion del tooltip (plugin solo para este grafico)
  const cursor = {
    id: 'cursor',
    afterDatasetsDraw(chart) {
      const activo = chart.tooltip?.getActiveElements?.() || [];
      if (!activo.length) return;
      const { ctx, chartArea: { top, bottom } } = chart;
      const x = Math.round(activo[0].element.x) + 0.5;
      ctx.save(); ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom);
      ctx.lineWidth = 1; ctx.strokeStyle = css('--ink'); ctx.stroke(); ctx.restore();
    },
  };

  // Curva del dia (REData cada 5 min): real continua, prevista discontinua, programada en escalon
  function pintarDemandaDia(doc) {
    const horas = doc.horas.map((h) => h.slice(0, 5));          // "00:05+01:00" -> "00:05"
    const desfase = (i) => `UTC${doc.horas[i].slice(5, 8).replace('+0', '+')}`;
    const estilo = {
      real: { color: css('--serie-real'), borderWidth: 2.5 },
      prevista: { color: css('--serie-prevista'), borderWidth: 2, borderDash: [6, 4] },
      programada: { color: css('--serie-programada'), borderWidth: 2, stepped: 'after' },
    };
    const ctx = document.getElementById('c-demanda-dia');
    new Chart(ctx, {
      type: 'line',
      data: {
        labels: horas,
        datasets: doc.series.map((s) => {
          const e = estilo[s.id];
          return { label: s.nombre, data: s.valores, borderColor: e.color, backgroundColor: e.color, borderWidth: e.borderWidth,
            borderDash: e.borderDash, stepped: e.stepped || false, pointRadius: 0, pointHoverRadius: 3, tension: 0, pointStyle: 'line' };
        }),
      },
      options: baseOpciones({
        animation: false,
        scales: {
          ...baseOpciones().scales,
          x: { ...baseOpciones().scales.x, ticks: { ...baseOpciones().scales.x.ticks, autoSkip: false, maxRotation: 0,
            callback: (v, i) => (horas[i].endsWith(':00') && +horas[i].slice(0, 2) % 2 === 0 ? horas[i].slice(0, 2) : null) } },
          y: { ...baseOpciones().scales.y, ticks: { ...baseOpciones().scales.y.ticks, callback: (v) => nf(0).format(v) } },
        },
        plugins: {
          ...baseOpciones().plugins,
          // leyenda con muestras de linea: cada serie ensena su trazo (continuo, discontinuo, escalon)
          legend: { ...baseOpciones().plugins.legend, labels: { ...baseOpciones().plugins.legend.labels, usePointStyle: true, boxWidth: 28 } },
          tooltip: {
            backgroundColor: css('--ink'), titleColor: '#fff', bodyColor: '#fff', boxPadding: 4,
            titleFont: { family: css('--font'), weight: '600' }, bodyFont: { family: css('--font') },
            callbacks: {
              title: (items) => `${horas[items[0].dataIndex]} (${desfase(items[0].dataIndex)})`,
              label: (c) => `${c.dataset.label}: ${c.parsed.y == null ? 's/d' : nf(0).format(c.parsed.y) + ' MW'}`,
            },
          },
        },
      }),
      plugins: [cursor],
    });

    const real = doc.series.find((s) => s.id === 'real').valores;
    const iMax = real.indexOf(Math.max(...real.filter((v) => v != null)));
    const iMin = real.indexOf(Math.min(...real.filter((v) => v != null)));
    const act = doc.actualizado_fuente ? new Date(doc.actualizado_fuente).toLocaleString('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 's/d';
    document.getElementById('demanda-dia-explain').textContent =
      `Demanda eléctrica nacional del ${fechaLarga(doc.dia)}, cada 5 minutos: la real, la que Red Eléctrica preveía y la programada, en megavatios (MW).`;
    document.getElementById('demanda-dia-nota').textContent =
      `Máxima real: ${nf(0).format(real[iMax])} MW a las ${horas[iMax]}. Mínima: ${nf(0).format(real[iMin])} MW a las ${horas[iMin]}. Fuente: Red Eléctrica (REData), actualizado el ${act}.`;
    ctx.setAttribute('aria-label', `Demanda eléctrica del ${fechaLarga(doc.dia)} cada 5 minutos. Máxima real ${nf(0).format(real[iMax])} MW a las ${horas[iMax]}; mínima ${nf(0).format(real[iMin])} MW a las ${horas[iMin]}.`);
    const enlace = `<a href="${esc(doc.url_fuente)}">${esc(doc.via)}</a>`;
    document.getElementById('lista-fuentes').insertAdjacentHTML('beforeend',
      `<li><strong>Demanda del día cada 5 minutos</strong><span>${esc(doc.fuente)}. Vía ${enlace}. Actualizado el ${esc(act)}.</span><span>${esc(doc.licencia)}</span></li>`);
  }

  function pintarFuentes(docs) {
    const vistas = new Set();
    const items = [];
    for (const d of docs) for (const s of d.series) {
      if (vistas.has(s.id) || s.id === 'otras') continue;
      vistas.add(s.id);
      const act = s.actualizado_fuente ? new Date(s.actualizado_fuente).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }) : 's/d';
      const enlace = s.url_dato ? `<a href="${esc(s.url_dato)}">${esc(s.via)}</a>` : esc(s.via);
      items.push(`<li><strong>${esc(s.nombre)}</strong><span>${esc(s.fuente)}. Vía ${enlace}. Actualizado el ${act}.</span><span>${esc(s.licencia)}</span></li>`);
    }
    items.push('<li><strong>Otras</strong><span>Calculado como 100 % menos la suma de las tecnologías anteriores (Eurostat).</span></li>');
    document.getElementById('lista-fuentes').innerHTML = items.join('');
  }

  async function iniciar() {
    const topbar = document.querySelector('.topbar');
    addEventListener('scroll', () => topbar.classList.toggle('scrolled', scrollY > 8), { passive: true });
    try {
      const [precios, mix, demanda] = await Promise.all([cargar('precios'), cargar('mix'), cargar('demanda')]);
      if (typeof Chart === 'undefined') throw new Error('no se pudo cargar la librería de gráficos');
      Chart.defaults.locale = 'es-ES';
      const act = new Date(precios.actualizado_en);
      // el resto de la frase ya esta en el HTML: solo se rellena la fecha (evita saltos de maquetacion)
      document.getElementById('fecha').textContent =
        `${act.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })} a las ${act.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
      if (demanda.fuente_alternativa) {
        const aviso = document.getElementById('aviso');
        aviso.textContent = 'La demanda se muestra por meses. Los datos diarios de Red Eléctrica (ESIOS) se añadirán más adelante.';
        aviso.hidden = false;
      }
      pintarPrecios(precios);
      pintarMix(mix);
      pintarDemanda(demanda);
      pintarFuentes([precios, mix, demanda]);
    } catch (e) {
      document.getElementById('actualizado').textContent = `No se han podido cargar los datos (${e.message}). Prueba a recargar la página.`;
      console.error(e);
      return;
    }
    // La curva del dia es independiente: si falla, solo su panel muestra el error
    try {
      pintarDemandaDia(await cargar('demanda-dia'));
    } catch (e) {
      document.getElementById('demanda-dia-nota').textContent = `No se ha podido cargar la curva del día (${e.message}).`;
      console.error(e);
    }
  }
  iniciar();
})();
