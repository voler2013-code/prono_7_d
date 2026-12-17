// =====================================================================
// Prono térmico — lógica y pantalla. La configuración está en config.js
// =====================================================================
(function (root) {
  "use strict";

  const C = root.CONFIG;
  const U = C.umbrales;
  const TZ = "America/Argentina/Buenos_Aires";
  const DIR16 = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
                 "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
  const NIVELES_STD = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500];
  const NIVELES_STD_ALTOS = [400, 300, 250, 200];
  const NOMBRE_MODELO = {
    icon_seamless: "ICON", gfs_seamless: "GFS", meteofrance_seamless: "Météo-France",
    ecmwf_ifs025: "ECMWF", ukmo_seamless: "UKMO", gem_seamless: "GEM",
    cma_grapes_global: "CMA",
  };

  // -------------------------------------------------------------------
  // Utilidades
  // -------------------------------------------------------------------
  const esNum = (x) => typeof x === "number" && isFinite(x);
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const r1 = (x) => (esNum(x) ? Math.round(x * 10) / 10 : null);
  const pad = (h) => String(h).padStart(2, "0");

  function mediana(a) {
    const v = a.filter(esNum).sort((x, y) => x - y);
    if (!v.length) return null;
    const m = v.length >> 1;
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }
  function desvio(a) {
    const v = a.filter(esNum);
    if (v.length < 2) return 0;
    const mu = v.reduce((s, x) => s + x, 0) / v.length;
    return Math.sqrt(v.reduce((s, x) => s + (x - mu) ** 2, 0) / v.length);
  }
  const angDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
  const dirLabel = (d) => (esNum(d) ? DIR16[Math.round((((d % 360) + 360) % 360) / 22.5) % 16] : "—");
  function dirCentro(lbl) {
    const i = DIR16.indexOf(String(lbl).trim().toUpperCase());
    return i < 0 ? null : i * 22.5;
  }
  // Viento a componentes (de dónde viene → vector hacia dónde va)
  function aUV(ws, wd) {
    const r = (wd * Math.PI) / 180;
    return [-ws * Math.sin(r), -ws * Math.cos(r)];
  }
  function deUV(u, v) {
    if (Math.abs(u) < 1e-6 && Math.abs(v) < 1e-6) return null;
    return ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;
  }
  // Punto de rocío (Magnus), igual que en prono_termico3.py
  function rocio(T, RH) {
    if (!esNum(T) || !esNum(RH) || RH <= 0) return null;
    const a = 17.62, b = 243.12;
    const g = Math.log(Math.min(RH, 100) / 100) + (a * T) / (b + T);
    return (b * g) / (a - g);
  }
  // Altura aproximada de atmósfera estándar (solo si falta el geopotencial)
  const zISA = (p) => 44330.8 * (1 - Math.pow(p / 1013.25, 0.190263));

  // Pendiente por mínimos cuadrados (°C por km)
  function pendiente(xs, ys) {
    const n = xs.length;
    if (n < 2) return null;
    const mx = xs.reduce((s, x) => s + x, 0) / n;
    const my = ys.reduce((s, y) => s + y, 0) / n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      den += (xs[i] - mx) ** 2;
    }
    return den > 0 ? num / den : null;
  }

  // -------------------------------------------------------------------
  // Descarga Open-Meteo: una petición por modelo con los 6 lugares y 7 días
  // -------------------------------------------------------------------
  function variables(reducido) {
    const niv = reducido ? C.niveles.filter((p) => NIVELES_STD.includes(p)) : C.niveles;
    const v = ["temperature_2m", "relative_humidity_2m", "wind_speed_10m",
      "wind_direction_10m", "wind_gusts_10m", "precipitation",
      "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high"];
    if (!reducido) v.push("cape");
    niv.forEach((p) => {
      v.push(`temperature_${p}hPa`, `relative_humidity_${p}hPa`, `wind_speed_${p}hPa`,
        `wind_direction_${p}hPa`, `geopotential_height_${p}hPa`);
      if (!reducido) v.push(`cloud_cover_${p}hPa`);
    });
    // Niveles altos, solo para el gráfico completo del sondeo
    (C.nivelesAltos || []).filter((p) => !reducido || NIVELES_STD_ALTOS.includes(p)).forEach((p) => {
      v.push(`temperature_${p}hPa`, `relative_humidity_${p}hPa`, `geopotential_height_${p}hPa`,
        `wind_speed_${p}hPa`, `wind_direction_${p}hPa`);
    });
    return v;
  }

  function urlModelo(modelo, reducido) {
    const lat = C.lugares.map((l) => l.lat).join(",");
    const lon = C.lugares.map((l) => l.lon).join(",");
    return "https://api.open-meteo.com/v1/forecast" +
      `?latitude=${lat}&longitude=${lon}` +
      `&hourly=${variables(reducido).join(",")}` +
      `&models=${modelo}&timezone=${encodeURIComponent(TZ)}` +
      `&forecast_days=${C.dias}${C.diasAtras ? `&past_days=${C.diasAtras}` : ""}&wind_speed_unit=kmh`;
  }

  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

  // ms: espera hasta que el servidor empieza a responder; msBajada: tiempo extra para
  // terminar de bajar la respuesta (las de algunos modelos son grandes)
  async function pedir(url, ms, msBajada) {
    const ctl = new AbortController();
    let t = setTimeout(() => ctl.abort(), ms || 20000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      clearTimeout(t);
      t = setTimeout(() => ctl.abort(), msBajada || 30000);
      let j = null, error = null;
      try { j = await r.json(); } catch (e) { error = e.name === "AbortError" ? "descarga incompleta" : "respuesta inválida"; }
      return { status: r.status, json: j, error };
    } catch (e) {
      return { status: 0, error: e.name === "AbortError" ? "tiempo agotado" : "sin conexión" };
    } finally {
      clearTimeout(t);
    }
  }

  // ---- Servidor: primero la API paga (customer-api + apikey); si falla, la gratuita ----
  const CLAVE_API = "pronoTermico:apikey";
  function claveApi() {
    try { return localStorage.getItem(CLAVE_API) || C.apiKey || ""; } catch (e) { return C.apiKey || ""; }
  }
  let pagaDeshabilitada = false; // tras un rechazo de la clave (401/403) en esta sesión
  const SERV_GRATIS = { host: "api.open-meteo.com", key: "", tipo: "gratis" };
  const servPaga = () => ({ host: (C.apiPaga && C.apiPaga.host) || "customer-api.open-meteo.com", key: claveApi(), tipo: "paga" });
  function conServidor(url, srv) {
    return url.replace("https://api.open-meteo.com/", `https://${srv.host}/`) +
      (srv.key ? `&apikey=${encodeURIComponent(srv.key)}` : "");
  }
  function errorCon(res) {
    const e = new Error((res.json && res.json.reason) || res.error || `error ${res.status}`);
    e.status = res.status;
    return e;
  }

  // Consulta aparte y chica: calor del suelo y radiación (térmica), capa límite (techo),
  // CIN, índice de levantamiento y código de tiempo (resumen), probabilidad de lluvia y
  // nubosidad total. Si falla, se prueba solo con la radiación; si falla también, se ignora.
  function urlExtra(modelo, vars) {
    const lat = C.lugares.map((l) => l.lat).join(",");
    const lon = C.lugares.map((l) => l.lon).join(",");
    return "https://api.open-meteo.com/v1/forecast" +
      `?latitude=${lat}&longitude=${lon}&hourly=${vars.join(",")}` +
      `&models=${modelo}&timezone=${encodeURIComponent(TZ)}&forecast_days=${C.dias}${C.diasAtras ? `&past_days=${C.diasAtras}` : ""}`;
  }
  async function descargarExtra(modelo, srv) {
    const todas = ["sensible_heat_flux", "shortwave_radiation", "boundary_layer_height",
      "convective_inhibition", "lifted_index", "weather_code", "precipitation_probability", "cloud_cover"];
    for (const vars of [todas, ["shortwave_radiation", "cloud_cover", "weather_code"], ["shortwave_radiation"]]) {
      const res = await pedir(conServidor(urlExtra(modelo, vars), srv), U.esperaExtraSeg * 1000);
      if (res.status === 200 && res.json) return Array.isArray(res.json) ? res.json : [res.json];
      if (res.status !== 400) return null;
    }
    return null;
  }

  async function descargarModeloEn(modelo, aviso, srv, limite) {
    const paga = srv.tipo === "paga";
    let reducido = false;
    for (let intento = 0; intento < 4; intento++) {
      const resta = limite - Date.now();
      if (resta < 3000) throw new Error("no respondió a tiempo");
      const espera = Math.min((paga ? U.esperaPagaSeg : U.esperaGratisSeg) * 1000, resta);
      const res = await pedir(conServidor(urlModelo(modelo, reducido), srv), espera, U.esperaBajadaSeg * 1000);
      if (res.status === 200 && res.json) {
        let extra = null;
        try { extra = await descargarExtra(modelo, srv); } catch (e) { extra = null; }
        return { datos: Array.isArray(res.json) ? res.json : [res.json], reducido, extra, api: srv.tipo };
      }
      // Variable no disponible en ese modelo → se reintenta con niveles estándar
      if (res.status === 400 && !reducido) { reducido = true; continue; }
      // Con la API paga no se espera: ante límite o falla se pasa a la gratuita
      if (res.status === 429 && !paga) {
        for (let s = 65; s > 0; s--) { aviso(`Límite de la API: reintento en ${s} s`); await esperar(1000); }
        continue;
      }
      const sinDatos = res.status === 0 || (res.status === 200 && !res.json);
      if (sinDatos && !paga && intento < 1) { await esperar(1000); continue; }
      throw errorCon(res);
    }
    throw new Error("no respondió");
  }

  // Cada modelo tiene un tope total de espera (esperaMaxModeloSeg); la API paga, si
  // no responde, pasa enseguida a la gratuita.
  async function descargarModelo(modelo, aviso) {
    const limite = Date.now() + U.esperaMaxModeloSeg * 1000;
    if (claveApi() && !pagaDeshabilitada) {
      try {
        return await descargarModeloEn(modelo, aviso, servPaga(), limite);
      } catch (e) {
        if (e.status === 401 || e.status === 403) pagaDeshabilitada = true;
      }
    }
    return descargarModeloEn(modelo, aviso, SERV_GRATIS, Math.max(limite, Date.now() + U.esperaGratisSeg * 1000));
  }

  async function descargarTodo(onProg, onParcial) {
    const ok = {}, err = {}, estado = {};
    let parcialHecho = false;
    const cola = C.modelos.slice();
    let hechos = 0;
    C.modelos.forEach((m) => (estado[m] = "espera"));
    async function trabajador() {
      while (cola.length) {
        const m = cola.shift();
        estado[m] = "bajando";
        onProg(hechos, estado);
        try {
          ok[m] = await descargarModelo(m, (msg) => onProg(hechos, estado, msg));
          estado[m] = "ok";
        } catch (e) {
          err[m] = e.message;
          estado[m] = "error";
        }
        hechos++;
        onProg(hechos, estado);
        // Con suficientes modelos se muestra un adelanto mientras llegan los demás
        if (onParcial && !parcialHecho && hechos < C.modelos.length && Object.keys(ok).length >= U.modelosParaMostrar) {
          parcialHecho = true;
          try { onParcial(Object.assign({}, ok)); } catch (e) { /* el adelanto no debe cortar la descarga */ }
        }
      }
    }
    await Promise.all([trabajador(), trabajador(), trabajador()]);
    return { ok, err };
  }

  // Próxima actualización recomendada: para cada modelo, última disponibilidad
  // + intervalo entre corridas + margen; se elige el horario en que ya se
  // actualizó la mayoría (por defecto 5 de 7). Devuelve ms o null.
  async function proximaActualizacion() {
    const P = C.proximaActualizacion;
    if (!P) return null;
    const ahora = Date.now() / 1000, margen = (P.margenMin || 0) * 60;
    const ts = (await Promise.all(C.modelos.map(async (m) => {
      const d = P.dominios[m];
      if (!d) return null;
      const r = await pedir(P.url.replace("{dominio}", d));
      const j = r.status === 200 ? r.json : null;
      if (!j || !esNum(j.last_run_availability_time) || !esNum(j.update_interval_seconds)) return null;
      const t = j.last_run_availability_time + j.update_interval_seconds + margen;
      return t < ahora ? ahora + margen : t; // modelo demorado: puede salir en cualquier momento
    }))).filter(esNum).sort((a, b) => a - b);
    if (!ts.length) return null;
    const k = Math.min(ts.length, Math.max(1, Math.ceil((ts.length * P.minModelos) / C.modelos.length)));
    return Math.round(ts[k - 1] * 1000);
  }

  // -------------------------------------------------------------------
  // Procesamiento: perfil por modelo → interpolación → medianas
  // -------------------------------------------------------------------
  // Completa alturas faltantes interpolando en ln(p) (niveles de 1000 a 500)
  function completarZ(niv) {
    const conZ = niv.map((o, i) => (esNum(o.z) ? i : -1)).filter((i) => i >= 0);
    niv.forEach((o, i) => {
      if (esNum(o.z)) return;
      const a = conZ.filter((k) => k < i).pop();
      const b = conZ.find((k) => k > i);
      if (a !== undefined && b !== undefined) {
        const f = (Math.log(niv[a].p) - Math.log(o.p)) / (Math.log(niv[a].p) - Math.log(niv[b].p));
        o.z = niv[a].z + f * (niv[b].z - niv[a].z);
      } else if (a !== undefined || b !== undefined) {
        const k = a !== undefined ? a : b;
        o.z = zISA(o.p) + (niv[k].z - zISA(niv[k].p));
      } else {
        o.z = zISA(o.p);
      }
    });
  }

  // Interpolación lineal en altura de los niveles que el modelo no entrega
  function interpolarEnZ(niv, k) {
    const val = niv.map((o, i) => (esNum(o[k]) ? i : -1)).filter((i) => i >= 0);
    if (val.length < 2) return;
    niv.forEach((o, i) => {
      if (esNum(o[k])) return;
      const a = val.filter((j) => j < i).pop();
      const b = val.find((j) => j > i);
      if (a === undefined || b === undefined) return;
      const za = niv[a].z, zb = niv[b].z;
      if (!(zb > za)) return;
      o[k] = niv[a][k] + ((o.z - za) / (zb - za)) * (niv[b][k] - niv[a][k]);
    });
  }

  function perfilModelo(h, t) {
    const g = (k) => { const a = h[k]; return a && esNum(a[t]) ? a[t] : null; };
    const niv = C.niveles.map((p) => {
      const o = {
        p, z: g(`geopotential_height_${p}hPa`), T: g(`temperature_${p}hPa`),
        RH: g(`relative_humidity_${p}hPa`), ws: g(`wind_speed_${p}hPa`),
        wd: g(`wind_direction_${p}hPa`), cc: g(`cloud_cover_${p}hPa`), u: null, v: null,
      };
      if (esNum(o.RH)) o.RH = Math.max(0, Math.min(100, o.RH));
      if (esNum(o.ws) && esNum(o.wd)) [o.u, o.v] = aUV(o.ws, o.wd);
      return o;
    });
    completarZ(niv);
    ["T", "RH", "ws", "u", "v", "cc"].forEach((k) => interpolarEnZ(niv, k));
    niv.forEach((o) => {
      o.RH = esNum(o.RH) ? Math.max(0, Math.min(100, o.RH)) : null;
      o.Td = rocio(o.T, o.RH);
    });
    return niv;
  }

  // Niveles altos (solo T y rocío, para el gráfico completo del sondeo)
  function perfilAltoModelo(h, t, nivBajo) {
    const g = (k) => { const a = h[k]; return a && esNum(a[t]) ? a[t] : null; };
    const ref = nivBajo.filter((o) => esNum(o.z)).pop();
    return (C.nivelesAltos || []).map((p) => {
      let z = g(`geopotential_height_${p}hPa`);
      if (!esNum(z)) z = ref ? zISA(p) + (ref.z - zISA(ref.p)) : zISA(p);
      const T = g(`temperature_${p}hPa`), RH = g(`relative_humidity_${p}hPa`);
      const ws = g(`wind_speed_${p}hPa`), wd = g(`wind_direction_${p}hPa`);
      const [u, v] = esNum(ws) && esNum(wd) ? aUV(ws, wd) : [null, null];
      return { z, T, Td: rocio(T, esNum(RH) ? Math.max(0, Math.min(100, RH)) : null), u, v };
    });
  }

  // Moda (valor más repetido) para el código de tiempo
  function moda(a) {
    const c = {};
    a.filter(esNum).forEach((x) => (c[x] = (c[x] || 0) + 1));
    let mejor = null;
    Object.keys(c).forEach((k) => { if (mejor === null || c[k] > c[mejor] || (c[k] === c[mejor] && +k > +mejor)) mejor = k; });
    return mejor === null ? null : +mejor;
  }

  function superficieModelo(h, t) {
    const g = (k) => { const a = h[k]; return a && esNum(a[t]) ? a[t] : null; };
    return {
      T: g("temperature_2m"), RH: g("relative_humidity_2m"), ws: g("wind_speed_10m"),
      wd: g("wind_direction_10m"), gust: g("wind_gusts_10m"), pp: g("precipitation"),
      cl: g("cloud_cover_low"), cm: g("cloud_cover_mid"), ch: g("cloud_cover_high"),
      cape: g("cape"),
    };
  }

  function agregarHora(perfiles, sups, nivelesViento) {
    const niv = C.niveles.map((p, k) => {
      const col = perfiles.map((pr) => pr.niv[k]);
      const m = (key) => mediana(col.map((o) => o[key]));
      // Dirección: mediana de cada componente → E si dicen ENE, E y ESE
      const u = m("u"), v = m("v");
      return {
        p, z: r1(m("z")), T: r1(m("T")), Td: r1(m("Td")), RH: r1(m("RH")),
        ws: r1(m("ws")), wd: esNum(u) && esNum(v) ? r1(deUV(u, v)) : null,
        cc: r1(m("cc")), n: col.filter((o) => esNum(o.T)).length,
      };
    });

    const sv = (k) => mediana(sups.map((s) => s[k]));
    const uv10 = sups.filter((s) => esNum(s.ws) && esNum(s.wd)).map((s) => aUV(s.ws, s.wd));
    const sup = {
      T: r1(sv("T")), Td: r1(mediana(sups.map((s) => rocio(s.T, s.RH)))), RH: r1(sv("RH")),
      ws: r1(sv("ws")),
      wd: uv10.length ? r1(deUV(mediana(uv10.map((a) => a[0])), mediana(uv10.map((a) => a[1])))) : null,
      gust: r1(sv("gust")), pp: r1(sv("pp")), cl: r1(sv("cl")), cm: r1(sv("cm")),
      ch: r1(sv("ch")), cape: esNum(sv("cape")) ? Math.round(sv("cape")) : null,
      rad: esNum(sv("rad")) ? Math.round(sv("rad")) : null,
      calor: esNum(sv("calor")) ? Math.round(sv("calor")) : null,
      blh: esNum(sv("blh")) ? Math.round(sv("blh")) : null,
      cin: esNum(mediana(sups.map((s) => (esNum(s.cin) ? Math.abs(s.cin) : null)))) ? Math.round(mediana(sups.map((s) => (esNum(s.cin) ? Math.abs(s.cin) : null)))) : null,
      li: r1(sv("li")),
      code: moda(sups.map((s) => s.code)),
      prob: esNum(sv("prob")) ? Math.round(sv("prob")) : null,
      cct: esNum(sv("cct")) ? Math.round(sv("cct")) : null,
    };
    // Por modelo, para probabilidades por acuerdo entre modelos (tormentas)
    const conv = sups.map((s) => [esNum(s.cape) ? Math.round(s.cape) : null, r1(s.li),
      esNum(s.code) ? s.code : null, esNum(s.cin) ? Math.round(Math.abs(s.cin)) : null]);

    // Viento de cada modelo en los niveles configurados (para la confianza)
    const vm = {};
    nivelesViento.forEach((p) => {
      const k = C.niveles.indexOf(p);
      if (k < 0) return;
      vm[p] = perfiles.map((pr) => {
        const o = pr.niv[k];
        return esNum(o.ws) && esNum(o.u) ? [r1(o.ws), r1(deUV(o.u, o.v))] : null;
      }).filter(Boolean);
    });
    // Niveles altos: mediana entre modelos
    const altos = (C.nivelesAltos || []).map((p, k) => {
      const col = perfiles.map((pr) => pr.altos && pr.altos[k]).filter(Boolean);
      const z = mediana(col.map((o) => o.z)), T = mediana(col.map((o) => o.T)), Td = mediana(col.map((o) => o.Td));
      const u = mediana(col.map((o) => o.u)), v = mediana(col.map((o) => o.v));
      const wd = esNum(u) && esNum(v) ? deUV(u, v) : null;
      return esNum(z) && esNum(T) ? [Math.round(z), r1(T), r1(Td), esNum(wd) ? Math.round(wd) : null] : null;
    }).filter(Boolean);
    return { niv, sup, vm, nm: perfiles.length, conv, altos };
  }

  function procesar(ok) {
    const modelos = Object.keys(ok);
    const A = {
      creado: Date.now(), modelos,
      reducidos: modelos.filter((m) => ok[m].reducido), lugares: {}, dias: [],
    };
    C.lugares.forEach((L, i) => {
      const locs = modelos
        .map((m) => ({ m, d: ok[m].datos[i], e: ok[m].extra && ok[m].extra[i] }))
        .filter((x) => x.d && x.d.hourly && Array.isArray(x.d.hourly.time));
      if (!locs.length) return;
      const elev = mediana(locs.map((x) => x.d.elevation));
      const times = locs[0].d.hourly.time;
      const idx = locs.map((x) => {
        const mp = {};
        x.d.hourly.time.forEach((t, j) => (mp[t] = j));
        return mp;
      });
      const idxE = locs.map((x) => {
        const mp = {};
        if (x.e && x.e.hourly && Array.isArray(x.e.hourly.time)) x.e.hourly.time.forEach((t, j) => (mp[t] = j));
        return mp;
      });
      const pp = {};
      locs.forEach((x, j) => {
        const a = x.d.hourly.precipitation;
        pp[x.m] = times.map((t) => {
          const k = idx[j][t];
          return k !== undefined && a && esNum(a[k]) ? r1(a[k]) : null;
        });
      });
      const nivelesViento = L.viento.map((v) => v.hPa);
      const horas = {};
      times.forEach((t) => {
        const hh = +t.slice(11, 13);
        if (hh < C.horaIni || hh > C.horaFin) return;
        const perfiles = [], sups = [], tm = {};
        let gfs = null;
        locs.forEach((x, j) => {
          const k = idx[j][t];
          if (k === undefined) return;
          const s = superficieModelo(x.d.hourly, k);
          const ke = idxE[j][t];
          if (ke !== undefined) {
            const he = x.e.hourly;
            const g = (key) => (he[key] && esNum(he[key][ke]) ? he[key][ke] : null);
            s.rad = g("shortwave_radiation");
            s.shf = g("sensible_heat_flux");
            s.blh = g("boundary_layer_height");
            s.cin = g("convective_inhibition");
            s.li = g("lifted_index");
            s.code = g("weather_code");
            s.prob = g("precipitation_probability");
            s.cct = g("cloud_cover");
          }
          s.calor = calorSuelo(s.shf, s.rad);
          if (Object.values(s).some(esNum)) sups.push(s);
          const pr = perfilModelo(x.d.hourly, k);
          if (!pr.some((o) => esNum(o.T))) return;
          perfiles.push({ m: x.m, niv: pr, altos: perfilAltoModelo(x.d.hourly, k, pr) });
          tm[x.m] = {
            s: r1(s.T),
            sd: r1(rocio(s.T, s.RH)),
            n: pr.map((o) => (esNum(o.z) && esNum(o.T) ? [Math.round(o.z), r1(o.T), r1(o.Td)] : null)),
          };
          if (x.m === C.modeloSondeo) {
            gfs = {
              sup: { T: r1(s.T), Td: r1(rocio(s.T, s.RH)) },
              niv: pr.filter((o) => esNum(o.z) && esNum(o.T) && esNum(o.Td))
                     .map((o) => [Math.round(o.z), r1(o.T), r1(o.Td)]),
            };
          }
        });
        if (!perfiles.length) return;
        const H = agregarHora(perfiles, sups, nivelesViento);
        H.gfs = gfs;
        H.tm = tm;
        horas[t.slice(0, 13)] = H;
      });
      A.lugares[L.id] = { elev: Math.round(elev || 0), times: times.map((t) => t.slice(0, 13)), pp, horas };
    });
    const uno = Object.values(A.lugares)[0];
    if (uno) A.dias = [...new Set(uno.times.map((t) => t.slice(0, 10)))].slice(0, C.dias + (C.diasAtras || 0));
    return A;
  }

  // -------------------------------------------------------------------
  // Techo y sondeo (GFS)
  // -------------------------------------------------------------------
  function puntosSondeo(H, elev, soloMediana) {
    let pts, fuente;
    const okGfs = !soloMediana && H.gfs && H.gfs.niv.length >= 3;
    if (okGfs) {
      fuente = "GFS";
      pts = H.gfs.niv.filter((a) => a[0] > elev + 10).map((a) => ({ z: a[0], T: a[1], Td: a[2] }));
      if (esNum(H.gfs.sup.T) && esNum(H.gfs.sup.Td)) pts.push({ z: elev, T: H.gfs.sup.T, Td: H.gfs.sup.Td });
    } else {
      fuente = "mediana";
      pts = H.niv.filter((n) => esNum(n.z) && n.z > elev + 10 && esNum(n.T) && esNum(n.Td))
                 .map((n) => ({ z: n.z, T: n.T, Td: n.Td }));
      if (esNum(H.sup.T) && esNum(H.sup.Td)) pts.push({ z: elev, T: H.sup.T, Td: H.sup.Td });
    }
    pts.sort((a, b) => a.z - b.z);
    return { pts, fuente };
  }

  // Techo: primer punto (subiendo desde el suelo) donde el rocío más se acerca
  // a la temperatura y por encima vuelve a aparecer una capa seca.
  function calcularTecho(pts, elev) {
    if (pts.length < 3) return { z: elev, tipo: "sin", dif: null };
    const desde = elev + U.techoBuscarDesde, hasta = U.techoBuscarHasta;
    const D = pts.map((p) => p.T - p.Td);
    for (let i = 1; i < pts.length - 1; i++) {
      const z = pts[i].z;
      if (z < desde) continue;
      if (z > hasta) break;
      if (D[i] <= D[i - 1] && D[i] < D[i + 1]) {
        for (let j = i + 1; j < pts.length && pts[j].z - z <= U.techoValidarEn; j++) {
          if (D[j] - D[i] >= U.techoValidarSubida) {
            return { z, dif: D[i], tipo: D[i] <= U.cumulosDifMax ? "cumulos" : "validado" };
          }
        }
      }
    }
    // Sin mínimo validado
    const ven = pts.map((p, i) => (p.z >= desde && p.z <= hasta ? i : -1)).filter((i) => i >= 0);
    if (ven.length >= 2) {
      let iMin = ven[0];
      ven.forEach((i) => { if (D[i] < D[iMin]) iMin = i; });
      if (iMin === ven[ven.length - 1] && D[iMin] < D[ven[0]] - 1) {
        return { z: pts[iMin].z, dif: D[iMin], tipo: "humedo" };
      }
    }
    // Térmica azul: aire de superficie enfriándose a 9,8 °C/km hasta igualar al ambiente
    const T0 = pts[0].T, z0 = pts[0].z;
    const exceso = (p) => T0 - (9.8 * (p.z - z0)) / 1000 - p.T;
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].z < desde) continue;
      const b = exceso(pts[i]);
      if (b <= 0) {
        const a = exceso(pts[i - 1]);
        const f = a > 0 && a > b ? a / (a - b) : 1;
        const z = pts[i - 1].z + f * (pts[i].z - pts[i - 1].z);
        return { z: Math.max(elev, z), dif: null, tipo: z <= elev + 100 ? "sin" : "azul" };
      }
    }
    return { z: pts[pts.length - 1].z, dif: null, tipo: "azul" };
  }

  // Calor que el suelo le da al aire (W/m²): el flujo de calor sensible del modelo
  // si existe y es razonable; si no, una fracción de la radiación solar.
  function calorSuelo(shf, rad) {
    const est = esNum(rad) ? Math.max(0, rad) * U.factorCalorRadiacion : null;
    if (esNum(shf)) {
      const h = Math.abs(shf); // algunos modelos usan signo negativo para el flujo hacia arriba
      if (!esNum(rad) || h <= Math.max(0, rad) + 50) return h;
    }
    return est;
  }

  // Térmica de Deardorff: w* = (g/T · calor/(ρ·cp) · altura de la capa)^(1/3).
  // Por altura (x = fracción de la capa): crece en el primer tramo, es plena en la
  // parte media (núcleo ≈ w*·factorNucleo) y baja hasta 0 al llegar al techo.
  // Neto = w − caída del parapente.
  function termicasDeardorff(H, elev, zTecho) {
    const out = {};
    const calor = H.sup.calor, T = H.sup.T;
    const zi = zTecho - elev;
    if (!esNum(calor) || !esNum(T) || !(zi > 50)) return null;
    const TK = T + 273.15;
    const pres = 101325 * Math.pow(1 - elev / 44330.8, 5.255);
    const rho = pres / (287 * TK);
    const wEst = Math.cbrt((9.81 / TK) * (Math.max(0, calor) / (rho * 1005)) * zi);
    const a = U.termicaPlenaDesde, b = U.termicaPlenaHasta;
    const forma = (x) => (x < a ? Math.cbrt(x / a) : x <= b ? 1 : Math.max(0, (1 - x) / (1 - b)));
    C.niveles.forEach((p, k) => {
      const nm = H.niv[k];
      if (!nm || !esNum(nm.z) || nm.z <= elev + 10 || nm.z > zTecho + 1) return;
      const x = (nm.z - elev) / zi;
      const w = wEst * U.factorNucleo * forma(x);
      out[p] = w - U.hundimientoParapente;
    });
    out._wEst = wEst;
    // Altura volable: donde la térmica (aire) baja del umbral, en el tramo que se apaga
    const wp = wEst * U.factorNucleo, um = U.alturaVolableUmbral;
    out._zVol = wp >= um ? elev + zi * (1 - ((1 - b) * um) / wp) : null;
    return out;
  }

  // Velocidad del aire en la térmica (Predelli), igual que prono_termico3.py
  function velocTermica(rocioTermica, rocio, temp) {
    const dif = rocioTermica - rocio;
    if (dif <= 0) return 0;
    const den = Math.pow(1.1, temp - rocio);
    if (!(den > 0)) return null;
    return 5.6 * Math.sqrt((Math.pow(1.1, dif) - 1) / den);
  }

  // Ascenso NETO del parapente (m/s) por nivel, hasta el techo inclusive:
  // por modelo, rocío de la térmica = rocío a 2 m − 1,8 °C/km; se resta el
  // hundimiento del parapente y se toma la mediana de los modelos.
  function termicas(H, elev, zTecho) {
    if (U.metodoTermica !== "predelli") {
      const d = termicasDeardorff(H, elev, zTecho);
      if (d) return d;
    }
    const out = {};
    if (!H.tm) return out;
    const mods = Object.values(H.tm);
    C.niveles.forEach((p, k) => {
      const nm = H.niv[k];
      if (!nm || !esNum(nm.z) || nm.z <= elev + 10 || nm.z > zTecho + 1) return;
      const vals = [];
      mods.forEach((t) => {
        const e = t.n[k];
        const td2 = esNum(t.sd) ? t.sd : H.sup.Td;
        const z = e && esNum(e[0]) ? e[0] : nm.z;
        const T = e && esNum(e[1]) ? e[1] : nm.T;
        const Td = e && esNum(e[2]) ? e[2] : nm.Td;
        if (!esNum(td2) || !esNum(T) || !esNum(Td)) return;
        const w = velocTermica(td2 - (z - elev) * 0.0018, Td, T);
        if (esNum(w)) vals.push(w - U.hundimientoParapente);
      });
      const m = mediana(vals);
      if (esNum(m)) out[p] = m;
    });
    return out;
  }

  // Descenso de temperatura de 200 m sobre el suelo al techo: mediana de las pendientes de cada modelo (°C/km)
  function descensoMediana(H, elev, zTecho) {
    if (!H.tm) return null;
    const desde = elev + (esNum(U.sondeoDesdeSuelo) ? U.sondeoDesdeSuelo : 200);
    const pend = Object.values(H.tm).map((t) => {
      const pts = t.n.filter((a) => a && a[0] >= desde - 1 && a[0] <= zTecho + 1).map((a) => ({ z: a[0], T: a[1] }));
      return pts.length >= 2 ? pendiente(pts.map((p) => p.z / 1000), pts.map((p) => p.T)) : null;
    });
    return mediana(pend);
  }

  // Sondeo: pendientes (regresión) de T y Td desde 200 m sobre el suelo hasta el techo
  function calcularSondeo(pts, zTecho, elev) {
    const desde = elev + (esNum(U.sondeoDesdeSuelo) ? U.sondeoDesdeSuelo : 200);
    const tramo = pts.filter((p) => p.z >= desde - 1 && p.z <= zTecho + 1);
    if (tramo.length < 2) return { ok: false, pendT: null, pendTd: null, motivo: "techo demasiado bajo" };
    const xs = tramo.map((p) => p.z / 1000);
    const pendT = pendiente(xs, tramo.map((p) => p.T));
    const pendTd = pendiente(xs, tramo.map((p) => p.Td));
    const okT = esNum(pendT) && pendT <= U.sondeoPendTMax;
    const okTd = esNum(pendTd) && pendTd >= U.sondeoPendTdMin;
    return { ok: okT && okTd, okT, okTd, pendT, pendTd, n: tramo.length };
  }

  // -------------------------------------------------------------------
  // Puntaje de un lugar a una hora
  // -------------------------------------------------------------------
  function dirsDe(cfg) {
    if (!cfg._c) cfg._c = cfg.dirs.split(/\s+/).map(dirCentro).filter(esNum);
    return cfg._c;
  }
  function gradosFuera(wd, centros) {
    return Math.min(...centros.map((c) => Math.max(0, angDiff(wd, c) - 11.25)));
  }
  // Puntaje de dirección: 1 dentro del sector; fuera baja lineal hasta 0 en "gCero" grados.
  // Con gCero = 0, cualquier dirección fuera del sector vale 0.
  function puntajeDir(fuera, gCero) {
    if (fuera <= 0) return 1;
    return gCero > 0 ? clamp01(1 - fuera / gCero) : 0;
  }
  function puntajeCapa(cc, umbral) {
    if (!esNum(cc) || cc <= umbral) return 1;
    return clamp01((100 - cc) / (100 - umbral));
  }
  function nivelP(H, p) {
    const k = C.niveles.indexOf(p);
    return k < 0 ? null : H.niv[k];
  }
  function lluviaVentana(SL, fecha, hora) {
    const sumas = Object.values(SL.pp).map((arr) => {
      let s = 0, n = 0;
      for (let h = hora - 2; h <= hora + 3; h++) {
        const k = SL.times.indexOf(`${fecha}T${pad(h)}`);
        if (k >= 0 && esNum(arr[k])) { s += arr[k]; n++; }
      }
      return n >= 4 ? s : null;
    });
    return mediana(sumas);
  }

  // Techo "experto" con la mediana de los modelos:
  //  - tope térmico: el aire del suelo (T a 2 m) sube enfriándose 9,8 °C/km hasta
  //    quedar más frío que el ambiente;
  //    (o la capa de mezcla, si es más alta);
  //  - base de cúmulos: 125 m por cada °C de diferencia entre T y rocío en el suelo;
  //  - techo = el más bajo de los dos.
  function techoExperto(pts, elev, blh) {
    const g = pts[0];
    if (!g || pts.length < 2) return { z: elev, tipo: "sin" };
    const T0 = g.T + U.techoExcesoParcela, z0 = g.z;
    const exceso = (p) => T0 - (9.8 * (p.z - z0)) / 1000 - p.T;
    let zTerm = pts[pts.length - 1].z;
    for (let i = 1; i < pts.length; i++) {
      const b = exceso(pts[i]);
      if (b <= 0) {
        const a = exceso(pts[i - 1]);
        const f = a > 0 && a > b ? a / (a - b) : 0;
        zTerm = pts[i - 1].z + f * (pts[i].z - pts[i - 1].z);
        break;
      }
    }
    // Capa de mezcla: desde el suelo, mientras la temperatura baje al menos
    // "lapsoMezcla" °C/km entre alturas consecutivas. Respaldo por si la T a 2 m
    // de los modelos no es coherente con el perfil.
    // (se saltea el tramo 2 m → primer nivel, que en los modelos suele ser poco fiable)
    let zMezcla = pts.length > 1 ? pts[1].z : z0;
    for (let i = 2; i < pts.length; i++) {
      const lapso = ((pts[i - 1].T - pts[i].T) * 1000) / Math.max(1, pts[i].z - pts[i - 1].z);
      if (lapso < U.lapsoMezcla) break;
      zMezcla = pts[i].z;
    }
    zTerm = Math.max(zTerm, zMezcla);
    // Capa límite del modelo (sobre el suelo): se promedia con el tope térmico calculado
    if (esNum(blh) && blh > 50 && U.usarCapaLimite) zTerm = (zTerm + elev + blh) / 2;
    const zBase = esNum(g.Td) ? z0 + U.lclMetrosPorGrado * Math.max(0, g.T - g.Td) : Infinity;
    if (Math.min(zTerm, zBase) <= elev + 100) return { z: elev, tipo: "sin", zTerm, zBase };
    if (zBase < zTerm) return { z: zBase, tipo: "cumulos", zTerm, zBase };
    return { z: zTerm, tipo: "azul", zTerm, zBase };
  }

  // Techo de una hora sin suavizar, con el método elegido en config.js
  function techoCrudo(SL, fecha, hora) {
    const H = SL.horas[`${fecha}T${pad(hora)}`];
    if (!H) return null;
    if (U.metodoTecho === "rocio") return calcularTecho(puntosSondeo(H, SL.elev).pts, SL.elev);
    return techoExperto(puntosSondeo(H, SL.elev, true).pts, SL.elev, H.sup.blh);
  }

  // Suavizado: mediana de la hora anterior, la actual y la siguiente
  // (elimina saltos aislados sin borrar la subida de la tarde)
  function techoSuavizado(SL, fecha, hora) {
    const actual = techoCrudo(SL, fecha, hora);
    if (!U.suavizarTecho || !actual) return actual;
    const c = [hora - 1, hora, hora + 1].map((h) => techoCrudo(SL, fecha, h)).filter(Boolean)
      .sort((a, b) => a.z - b.z);
    return c.length === 3 ? c[1] : c[0];
  }

  // Altura volable con la fórmula alternativa (sin _zVol): la altura más alta,
  // subiendo desde el suelo sin cortes, donde la térmica del aire supera el umbral
  function alturaVolable(term, H, elev) {
    if (term && "_zVol" in term) return term._zVol;
    const niv = C.niveles.map((p, k) => ({ p, z: H.niv[k] && H.niv[k].z }))
      .filter((n) => esNum(n.z) && esNum(term[n.p])).sort((x, y) => x.z - y.z);
    let ultimo = null;
    for (const n of niv) {
      if (term[n.p] + U.hundimientoParapente >= U.alturaVolableUmbral) ultimo = n.z;
      else if (ultimo !== null) break;
    }
    return ultimo;
  }

  function analizarHora(L, A, fecha, hora) {
    let term;
    const SL = A.lugares[L.id];
    if (!SL) return null;
    const H = SL.horas[`${fecha}T${pad(hora)}`];
    if (!H) return null;
    const elev = SL.elev;

    // Techo y sondeo
    const { pts, fuente } = puntosSondeo(H, elev);
    const techo = techoSuavizado(SL, fecha, hora);
    const sondeo = calcularSondeo(pts, techo.z, elev);
    sondeo.descenso = descensoMediana(H, elev, techo.z);
    const nMin = nivelP(H, L.techoMinHPa);
    const zMin = nMin && esNum(nMin.z) ? nMin.z : zISA(L.techoMinHPa);
    const sTecho = techo.z >= zMin ? 1 : clamp01((techo.z - elev) / Math.max(1, zMin - elev));

    // Viento en los niveles configurados (sobre el terreno y hasta el techo)
    const cfgs = L.viento
      .map((cfg) => ({ cfg, n: nivelP(H, cfg.hPa) }))
      // Los niveles configurados se evalúan siempre, aunque el terreno de las
      // coordenadas quede por encima (la presión manda, como en la configuración)
      .filter((x) => x.n && esNum(x.n.z) && esNum(x.n.ws))
      .sort((a, b) => a.n.z - b.n.z);
    let evals = [];
    cfgs.forEach((x, i) => {
      // El despegue (la altura más baja) se juzga con el viento de superficie (10 m),
      // no con el nivel de presión de esa altura; las alturas de arriba, con su nivel.
      const esBase = i === 0;
      const usaSup = esBase && esNum(H.sup.wd) && esNum(H.sup.ws);
      const wd = usaSup ? H.sup.wd : x.n.wd;
      const ws = usaSup ? H.sup.ws : x.n.ws;
      const z = esBase ? elev : x.n.z;
      const evaluado = esBase || x.n.z <= techo.z;
      const fuera = esNum(wd) ? gradosFuera(wd, dirsDe(x.cfg)) : 0;
      const sDir = puntajeDir(fuera, esBase ? U.dirGradosCeroBase : U.dirGradosCero);
      const max = x.cfg.max;
      const sVel = ws <= max ? 1 : clamp01(1 - (ws - max) / ((U.velFactorCero - 1) * max));
      evals.push({
        p: esBase ? null : x.cfg.hPa, z, ws, wd, max, dirs: x.cfg.dirs,
        fuera, sDir, sVel, s: sDir * sVel, evaluado, base: esBase,
      });
    });
    if (!evals.length && L.viento.length && esNum(H.sup.ws)) {
      // Todos los niveles quedaron bajo el terreno: se usa el viento a 10 m
      const cfg = L.viento[0];
      const fuera = esNum(H.sup.wd) ? gradosFuera(H.sup.wd, dirsDe(cfg)) : 0;
      const sDir = puntajeDir(fuera, U.dirGradosCeroBase);
      const sVel = H.sup.ws <= cfg.max ? 1 : clamp01(1 - (H.sup.ws - cfg.max) / ((U.velFactorCero - 1) * cfg.max));
      evals = [{ p: null, z: elev, ws: H.sup.ws, wd: H.sup.wd, max: cfg.max, dirs: cfg.dirs,
                 fuera, sDir, sVel, s: sDir * sVel, evaluado: true, base: true }];
    }
    const ev = evals.filter((e) => e.evaluado);
    const base = ev.find((e) => e.base) || null;
    // Viento en altura (calidad): promedio de los niveles evaluados por encima del despegue
    const arriba = ev.filter((e) => !e.base);
    const sVientoAltura = arriba.length ? arriba.reduce((s, e) => s + e.s, 0) / arriba.length : 1;
    // Racha en el suelo: debe ser menor que rachaSueloMax en todos los lugares
    const racha = H.sup.gust;
    const rachaFuerte = esNum(racha) && racha >= U.rachaSueloMax;

    // Nubes
    const sBaja = puntajeCapa(H.sup.cl, U.nubesBajas);
    const sMed = puntajeCapa(H.sup.cm, U.nubesMedias);
    const sAlt = puntajeCapa(H.sup.ch, U.nubesAltas);
    const wn = U.pesoNubes;
    const sNubes = (wn.bajas * sBaja + wn.medias * sMed + wn.altas * sAlt) / (wn.bajas + wn.medias + wn.altas);

    // Lluvia (para las 15 hs: acumulado 12–18 hs)
    const mm = lluviaVentana(SL, fecha, hora);
    const sLluvia = !esNum(mm) || mm < U.lluviaOk ? 1 : clamp01((U.lluviaCero - mm) / (U.lluviaCero - U.lluviaOk));

    // % = Calidad del día (suma ponderada) × Llave de despegue (el peor factor)
    const sDespegue = Math.min(base ? base.sDir : 1, base ? base.sVel : 1, rachaFuerte ? 0 : 1);
    const llave = Math.min(sDespegue, sLluvia);
    const calidadPartes = { viento: sVientoAltura, sondeo: sondeo.ok ? 1 : 0, techo: sTecho, nubes: sNubes };
    const P = C.pesos;
    const sumaP = Object.values(P).reduce((s, x) => s + x, 0) || 1;
    const calidad = Object.keys(P).reduce((s, k) => s + P[k] * (calidadPartes[k] ?? 1), 0) / sumaP;
    // Cielo cubierto (95–100% de nubosidad total): el lugar queda por debajo de 50%
    const cct = esNum(H.sup.cct) ? H.sup.cct : Math.max(...[H.sup.cl, H.sup.cm, H.sup.ch].filter(esNum), 0);
    const cubierto = cct >= U.cubiertoTotal;
    const pct = Math.round(100 * calidad * llave * (cubierto ? U.factorCubierto : 1));
    const partes = { despegue: sDespegue, ...calidadPartes, lluvia: sLluvia };

    // Razones (lo que no cumple)
    const razones = [];
    ev.forEach((e) => {
      if (e.s >= 0.999) return;
      let t = `Viento a ${fmtM(e.z)}: ${dirLabel(e.wd)} ${Math.round(e.ws)} km/h`;
      const det = [];
      if (e.sDir < 0.999) det.push(`dirección no útil (útiles: ${e.dirs})`);
      if (e.sVel < 0.999) det.push(`supera ${e.max} km/h`);
      razones.push(`${t} — ${det.join(", ")}`);
    });
    if (!sondeo.ok) {
      razones.push(esNum(sondeo.descenso)
        ? `Sondeo no aprobado (descenso prom. temp. capa útil: ${fmt1(-sondeo.descenso / 10)} °C/100 m)`
        : `Sondeo no aprobado: ${sondeo.motivo || "sin datos"}`);
    }
    if (sTecho < 0.999) razones.push(`${etiquetaTecho(techo)} ${fmtTecho(techo)}, por debajo del mínimo de ${fmtM(zMin)}`);
    if (sBaja < 0.999) {
      razones.push(`Nubes bajas: ${Math.round(H.sup.cl)}%`);
    }
    if (sMed < 0.999) razones.push(`Nubes medias: ${Math.round(H.sup.cm)}%`);
    if (sAlt < 0.999) razones.push(`Nubes altas: ${Math.round(H.sup.ch)}%`);
    if (rachaFuerte) razones.push(`Racha en el suelo: ${Math.round(racha)} km/h (debe ser menor a ${U.rachaSueloMax})`);
    if (sLluvia < 0.999) razones.push(`Lluvia acum.: ${fmt1(mm)} mm`);

    return {
      hora, pct, partes, calidad, llave, razones, cubierto, cct, rachaFuerte, techo, zMin, sondeo, fuente, pts, evals, base,
      ptsMed: puntosSondeo(H, elev, true).pts,
      termicas: (term = termicas(H, elev, techo.z)),
      zVol: alturaVolable(term, H, elev),
      mm, H, elev, conf: confianza(H, base, U),
    };
  }

  // Escala de tres niveles (pulgar arriba / medio / abajo)
  function nivelParte(x) {
    return x >= U.emojiBien ? "bien" : x >= U.emojiMedio ? "medio" : "mal";
  }
  function nivelSondeo(sd) {
    return sd.ok ? "bien" : sd.okT || sd.okTd ? "medio" : "mal";
  }

  function confianza(H, base, U) {
    const lst = (base && base.p && H.vm && H.vm[base.p]) || [];
    const dirs = lst.filter((a) => a[0] >= 3 && esNum(a[1])).map((a) => a[1]);
    const spread = dirs.length && base && esNum(base.wd)
      ? dirs.reduce((s, d) => s + angDiff(d, base.wd), 0) / dirs.length : 0;
    const sig = desvio(lst.map((a) => a[0]));
    const n = H.nm;
    let nivel = "media";
    if (n >= U.confAlta.modelos && spread < U.confAlta.dirSpread && sig < U.confAlta.velSigma) nivel = "alta";
    else if (n < U.confBaja.modelos || spread > U.confBaja.dirSpread || sig > U.confBaja.velSigma) nivel = "baja";
    return { nivel, n, spread, sig };
  }

  // -------------------------------------------------------------------
  // Resumen del día (9 a 18 hs)
  // -------------------------------------------------------------------
  const enRango = (a, b) => (a === b ? `${a} hs` : `${a} a ${b} hs`);
  function rangos(horas) {
    const out = [];
    horas.forEach((h) => {
      const r = out[out.length - 1];
      if (r && h === r[1] + 1) r[1] = h; else out.push([h, h]);
    });
    return out.map(([a, b]) => (a === b ? `${a} hs` : `${a} a ${b} hs`));
  }

  // ---------------- Resumen del día ----------------
  // Térmica en la parte plena de la capa (velocidad del aire, m/s)
  function termicaPlena(a) {
    const t = a.termicas || {};
    if (esNum(t._wEst)) return t._wEst * U.factorNucleo;
    const vals = Object.keys(t).filter((k) => k[0] !== "_").map((k) => t[k] + U.hundimientoParapente);
    return vals.length ? Math.max(...vals) : 0;
  }
  // Tramo contiguo más largo de una lista ordenada de horas
  function tramoMasLargo(horas) {
    let mejor = null, act = null;
    horas.forEach((h) => {
      if (act && h === act[1] + 1) act[1] = h; else act = [h, h];
      if (!mejor || act[1] - act[0] > mejor[1] - mejor[0]) mejor = [act[0], act[1]];
    });
    return mejor;
  }
  const esSur = (wd) => esNum(wd) && wd >= 168.75 && wd <= 236.25; // S, SSO, SO
  const fmtProb = (p) => `prob. ${Math.round(p / 10) * 10}%`;



  // Riesgo convectivo de una hora: 0 nada, 1 cúmulos congestus, 2 tormentas posibles, 3 probables
  function riesgoConvectivo(a) {
    const s = a.H.sup;
    const tapa = esNum(s.cin) && s.cin >= U.cinAlto * 2.5;
    if (esNum(s.code) && s.code >= 95) return 3;
    if (!esNum(s.cape) || s.cape < U.capeSobredesarrollo) return 0;
    if (!esNum(s.li)) return a.techo.tipo === "cumulos" || a.techo.tipo === "humedo" ? 1 : 0;
    if (!tapa && s.li <= U.liTormenta) return s.li <= U.liTormentaFuerte || s.cape >= U.capeTormentaFuerte ? 3 : 2;
    return 1;
  }
  // Probabilidad de tormenta: % de modelos con CAPE alto e inestabilidad, o con código de tormenta
  function probTormenta(a) {
    const conv = a.H.conv || [];
    const conLi = conv.filter((c) => esNum(c[1]) || esNum(c[2]));
    if (!conLi.length) return null;
    const si = conLi.filter((c) => (esNum(c[2]) && c[2] >= 95) || (esNum(c[0]) && c[0] >= U.capeSobredesarrollo && esNum(c[1]) && c[1] <= U.liTormenta));
    return (100 * si.length) / conLi.length;
  }

  // Devuelve frases [palabra principal, texto]. La principal va en negrita.
  function resumenDia(an, SL, fecha) {
    const ref = an[C.horaRef];
    if (!ref) return [["Sin datos", "."]];
    const hs = Object.keys(an).map(Number).sort((a, b) => a - b);
    const F = []; // [palabra, texto, prioridad para omitir: 0 nunca, mayor = se omite antes]

    // Ventana volable y plan de vuelo
    const vol = hs.filter((h) => an[h].pct >= 50);
    if (vol.length) {
      const buenas = vol.filter((h) => termicaPlena(an[h]) >= U.termicaBuena && riesgoConvectivo(an[h]) < 2 &&
        !(esNum(an[h].H.sup.pp) && an[h].H.sup.pp >= U.lluviaHoraMin));
      const plan = tramoMasLargo(buenas);
      const rv = rangos(vol);
      let t = vol.length === 1 ? `: solo a las ${vol[0]} hs` : `: ${rv.join(", ")}`;
      if (plan && !(rv.length === 1 && plan[0] === vol[0] && plan[1] === vol[vol.length - 1])) {
        t += plan[0] === plan[1] ? `; planificá el vuelo a las ${plan[0]} hs` : `; planificá el vuelo entre ${plan[0]} y ${plan[1]} hs`;
      }
      F.push(["Ventana volable", t + ".", 0]);
    } else {
      F.push(["Sin ventana volable", ".", 0]);
    }

    // Despegue
    const despegue = (a) => a.base;
    const manana = hs.filter((h) => h < C.horaRef && h >= 11 && despegue(an[h]) && despegue(an[h]).sDir === 0);
    if (manana.length) F.push(["Viento despegue", `: no útil hasta las ${manana[manana.length - 1]} hs.`, 1]);
    const post = hs.filter((h) => h > C.horaRef).find((h) => despegue(an[h]) && despegue(an[h]).sDir === 0);
    if (post) {
      const b = despegue(an[post]);
      F.push(["Cambio viento despegue", `: desde las ${post} hs pasa a ${dirLabel(b.wd)} ${Math.round(b.ws)} km/h (${fmtM(Math.max(b.z, an[post].elev))}), fuera de las direcciones útiles.`, 0]);
    } else {
      const fuerte = hs.filter((h) => h > C.horaRef).find((h) => despegue(an[h]) && despegue(an[h]).sVel === 0);
      if (fuerte) F.push(["Cambio viento despegue", `: sube a ${Math.round(despegue(an[fuerte]).ws)} km/h desde las ${fuerte} hs.`, 0]);
    }

    // Viento: cambios bruscos (solo dentro de la franja 12–18 hs)
    const vv = U.vientoVentana || [12, 18];
    const vtxt = [];
    for (const h of hs) {
      if (h < vv[0] || h + 2 > vv[1]) continue;
      const a = an[h], b = an[h + 2];
      if (!b || vtxt.length >= 1) continue;
      for (const ea of a.evals) {
        const eb = b.evals.find((e) => e.p === ea.p);
        if (!eb) continue;
        const dv = Math.abs(eb.ws - ea.ws);
        const dd = esNum(ea.wd) && esNum(eb.wd) && ea.ws >= 8 && eb.ws >= 8 ? angDiff(ea.wd, eb.wd) : 0;
        if (dv >= U.cambioVel || dd >= U.cambioDir) {
          vtxt.push(`cambio brusco a ${fmtM(Math.max(ea.z, a.elev))} entre las ${h} y las ${h + 2} hs (de ${dirLabel(ea.wd)} ${Math.round(ea.ws)} a ${dirLabel(eb.wd)} ${Math.round(eb.ws)} km/h)`);
          break;
        }
      }
    }
    // Aumento general de viento: en la franja, mayoría de alturas volables (suelo→altura volable) por
    // encima de su umbral de velocidad (usa el max de cada nivel, así se adapta si se cambian los umbrales).
    if (vol.length) {
      const fac = esNum(U.vientoSobreFactor) ? U.vientoSobreFactor : 1.1;
      const capa = (a) => a.evals.filter((e) => e.evaluado && esNum(e.ws) && e.z <= a.zVol + 1);
      let arranque = null;
      for (const h of hs.filter((x) => x >= vv[0] && x <= vv[1] && an[x])) {
        const niv = capa(an[h]).filter((e) => esNum(e.max));
        if (niv.length < 2) continue;
        const pasados = niv.filter((e) => e.ws >= e.max * fac).length;
        if (pasados >= Math.floor(niv.length / 2) + 1) { arranque = h; break; }
      }
      if (arranque !== null) {
        let pico = arranque, picoWs = -1;
        for (const h of hs.filter((x) => x >= arranque && x <= vv[1] && an[x])) {
          const ws = capa(an[h]).map((e) => e.ws);
          const mx = ws.length ? Math.max(...ws) : -1;
          if (mx > picoWs) { picoWs = mx; pico = h; }
        }
        vtxt.push(`aumento general (hasta ${Math.round(picoWs)} km/h; ${pico} hs) desde las ${arranque} hs`);
      }
    }
    if (vtxt.length) F.push(["Viento", `: ${vtxt.join("; ")}.`, 2]);

    // Sondeo: descenso de temperatura a las 15 hs (mediana de modelos), luego arranque, fuerza y turbulencia
    const desc = ref && ref.sondeo && esNum(ref.sondeo.descenso) ? `(${fmt1(ref.sondeo.descenso / 10).replace("−", "-")}°C/100m) ` : "";
    const arranque = hs.find((h) => termicaPlena(an[h]) >= U.alturaVolableUmbral && an[h].techo.z - an[h].elev >= 300);
    if (arranque === undefined) {
      F.push(["Sondeo", `: ${desc}térmicas muy débiles o nulas.`, 1]);
    } else {
      const partes = [];
      let finTapa = null;
      for (const h of hs.filter((x) => x >= arranque)) {
        const cin = an[h].H.sup.cin;
        if (esNum(cin) && cin >= U.cinAlto) finTapa = h; else break;
      }
      partes.push(finTapa !== null ? `térmicas débiles e intermitentes hasta ~${finTapa + 1} hs` : `térmicas desde ~${arranque} hs`);
      const fuertes = tramoMasLargo(hs.filter((h) => (finTapa === null || h > finTapa) && termicaPlena(an[h]) >= U.termicaBuena));
      if (fuertes) {
        const vals = [];
        for (let h = fuertes[0]; h <= fuertes[1]; h++) vals.push(termicaPlena(an[h]));
        const med = Math.round(mediana(vals) * 2) / 2, max = Math.max(...vals);
        let t = `${fuertes[0] === fuertes[1] ? "a las " + fuertes[0] + " hs" : "de " + enRango(fuertes[0], fuertes[1])}, ${fmt1(med).replace(",0", "")} m/s`;
        if (max >= U.termicaFuerte) t += ", fuertes";
        const vientoArriba = Math.max(0, ...an[fuertes[0]].evals.map((e) => e.ws));
        if (max >= U.termicaFuerte && vientoArriba >= 25) t += ", turbulentas";
        partes.push(t);
      }
      if (ref.sondeo && ref.sondeo.okT === false) partes.push("capa poco inestable");
      F.push(["Sondeo", `: ${desc}${partes.join("; ")}.`, 1]);
    }

    // Techo (altura volable) y su evolución
    const hsT = (vol.length ? hs.filter((h) => h >= vol[0] && h <= vol[vol.length - 1]) : hs.filter((h) => h >= 11 && h <= 17))
      .filter((h) => esNum(an[h].zVol));
    if (hsT.length) {
      const z0 = an[hsT[0]].zVol;
      let hMax = hsT[0];
      hsT.forEach((h) => { if (an[h].zVol > an[hMax].zVol) hMax = h; });
      const zMax = an[hMax].zVol;
      let t = zMax - z0 >= 200
        ? `: sube de ${fmtM(z0)} (${hsT[0]} hs) a ${fmtM(zMax)} (${hMax} hs)`
        : `: ~${fmtM(zMax)} ${hsT.length === 1 ? "a las " + hsT[0] + " hs" : "de " + enRango(hsT[0], hsT[hsT.length - 1])}`;
      const baja = hs.filter((h) => h > hMax).find((h) => esNum(an[h].zVol) && an[h].zVol < zMax - 300);
      if (baja) t += `; baja a ${fmtM(an[baja].zVol)} a las ${baja} hs`;
      F.push(["Techo", t + ".", 1]);
    }

    // Nubes
    const alturaCapa = (a, desde, hasta) => {
      let mejor = null;
      a.H.niv.forEach((n) => {
        if (!esNum(n.z) || !esNum(n.cc) || n.z <= a.elev || n.z < desde || n.z > hasta) return;
        if (!mejor || n.cc > mejor.cc) mejor = n;
      });
      return mejor && mejor.cc > 0 ? ` ~${fmtM(mejor.z)}` : "";
    };
    const nub = (a) => {
      const s = a.H.sup;
      if (esNum(s.cl) && s.cl > U.nubesBajas) return `nubes bajas ${Math.round(s.cl)}%${alturaCapa(a, 0, 3000)}`;
      if (esNum(s.cm) && s.cm > U.nubesMedias) return `nubes medias ${Math.round(s.cm)}%${alturaCapa(a, 3000, 8000)}`;
      if (esNum(s.ch) && s.ch > U.nubesAltas) return `nubes altas ${Math.round(s.ch)}% ~8.000 m o más`;
      return null;
    };
    const ntxt = [];
    const niebla = hs.filter((h) => esNum(an[h].H.sup.code) && (an[h].H.sup.code === 45 || an[h].H.sup.code === 48));
    if (niebla.length) ntxt.push(niebla[0] === hs[0] ? `niebla hasta ~${niebla[niebla.length - 1] + 1} hs` : `niebla de ${niebla[0]} a ${niebla[niebla.length - 1] + 1} hs`);
    const hn = hs.find((h) => nub(an[h]));
    const hc = hs.find((h) => h >= 10 && an[h].techo.tipo === "cumulos");
    if (hc !== undefined && (hn === undefined || hc < hn)) ntxt.push(`cúmulos desde ${hc} hs`);
    if (hn !== undefined) {
      const palabra = an[hn].cubierto ? "cubierto" : "nublado";
      ntxt.push(hn === hs[0] ? `${palabra} desde la mañana (${nub(an[hn])})` : `${palabra} desde ${hn} hs (${nub(an[hn])})`);
    }
    if (ntxt.length) F.push(["Nubes", `: ${ntxt.join("; ")}.`, hn !== undefined || niebla.length ? 1 : 3]);

    // Lluvia: horario según los modelos, acumulado y probabilidad
    const conLluvia = hs.filter((h) => esNum(an[h].H.sup.pp) && an[h].H.sup.pp >= U.lluviaHoraMin);
    const probOM = (hh) => { const v = hh.map((h) => an[h].H.sup.prob).filter(esNum); return v.length ? Math.max(...v) : null; };
    if (conLluvia.length) {
      const acum = conLluvia.reduce((t, h) => t + an[h].H.sup.pp, 0);
      const ini = conLluvia[0] - 1, fin = conLluvia[conLluvia.length - 1];
      let prob = probOM(conLluvia);
      if (!esNum(prob) && SL) {
        const claves = conLluvia.map((h) => SL.times.indexOf(`${fecha}T${pad(h)}`)).filter((k) => k >= 0);
        const sumas = Object.values(SL.pp).map((arr) => {
          const v = claves.map((k) => arr[k]).filter(esNum);
          return v.length ? v.reduce((t, x) => t + x, 0) : null;
        }).filter(esNum);
        if (sumas.length) prob = (100 * sumas.filter((x) => x >= 0.2).length) / sumas.length;
      }
      if (acum >= U.lluviaHoraAviso || (esNum(prob) && prob >= U.probLluviaAviso)) {
        const codes = conLluvia.map((h) => an[h].H.sup.code).filter(esNum);
        const tipo = codes.length && codes.every((c) => c >= 51 && c <= 57) ? "llovizna, " : codes.some((c) => c >= 80 && c <= 82) ? "chaparrones, " : "";
        F.push(["Lluvia acum.", ` ${ini}-${fin}hs: ${fmt1(acum)} mm${esNum(prob) || tipo ? ` (${tipo}${esNum(prob) ? fmtProb(prob) : ""})`.replace(", )", ")") : ""}.`, 0]);
      }
    } else {
      const hp = hs.find((h) => h >= 12 && esNum(an[h].H.sup.prob) && an[h].H.sup.prob >= U.probLluviaAviso);
      if (hp !== undefined) F.push(["Lluvia", `: chaparrones posibles desde ${hp} hs (${fmtProb(an[hp].H.sup.prob)}).`, 0]);
    }

    // Tormentas / sobredesarrollo
    const rTor = hs.filter((h) => riesgoConvectivo(an[h]) >= 2);
    if (rTor.length) {
      const nivel = Math.max(...rTor.map((h) => riesgoConvectivo(an[h])));
      const probs = rTor.map((h) => probTormenta(an[h])).filter(esNum);
      const capeMax = Math.max(...rTor.map((h) => an[h].H.sup.cape).filter(esNum), 0);
      const det = [];
      if (probs.length) det.push(fmtProb(Math.max(...probs)));
      const pMax = probs.length ? Math.max(...probs) : null;
      const palabra = esNum(pMax) ? (pMax >= 60 ? "probables" : pMax >= 30 ? "posibles" : "aisladas") : nivel >= 3 ? "probables" : "posibles";
      F.push(["Tormentas", `: ${palabra} desde ${rTor[0]} hs${det.length ? ", " + det.join(", ") : ""}${capeMax ? ` (CAPE ${Math.round(capeMax)})` : ""}.`, 0]);
    } else {
      const rSob = hs.filter((h) => riesgoConvectivo(an[h]) === 1);
      if (rSob.length) {
        const capeMax = Math.max(...rSob.map((h) => an[h].H.sup.cape).filter(esNum), 0);
        F.push(["Sobredesarrollo", `: cúmulos congestus desde ${rSob[0]} hs (CAPE ${Math.round(capeMax)}).`, 0]);
      }
    }

    // Entrada de Sur: giro abrupto a S–SO, baja la temperatura y sube el viento o las rachas
    for (const h of hs) {
      const b = an[h], a = an[h - 3] || an[h - 2];
      if (!a) continue;
      const s = b.H.sup, s0 = a.H.sup;
      if (esSur(s.wd) && !esSur(s0.wd) && esNum(s0.wd) && angDiff(s.wd, s0.wd) >= 45 &&
          esNum(s.T) && esNum(s0.T) && s0.T - s.T >= U.surBajaTemp &&
          ((esNum(s.ws) && esNum(s0.ws) && s.ws - s0.ws >= U.surSubeVel) || (esNum(s.gust) && s.gust >= U.surRacha))) {
        F.push(["Entrada de Sur", `: ~${h} hs, viento ${dirLabel(s.wd)} ${Math.round(s.ws)} km/h${esNum(s.gust) ? `, rachas ${Math.round(s.gust)}` : ""}, baja la temperatura ${Math.round(s0.T - s.T)} °C.`, 0]);
        break;
      }
    }

    // Largo: si sobran frases, se omiten primero las de mayor prioridad de omisión
    while (F.length > U.resumenMaxFrases) {
      const maxP = Math.max(...F.map((f) => f[2]));
      if (maxP <= 0) break;
      const i = F.map((f) => f[2]).lastIndexOf(maxP);
      F.splice(i, 1);
    }
    return F.map(([b, t]) => [b, t]);
  }

  // Lugar que no cumple: causas principales y qué hay aprovechable, en pocas palabras
  function motivoNoVolable(an) {
    const a = an[C.horaRef];
    if (!a) return "";
    const hs = Object.keys(an).map(Number).sort((x, y) => x - y);
    const causas = [];
    const b = a.base;
    if (b && b.sDir === 0) {
      const tarde = hs.filter((h) => h >= 12 && h <= 17);
      const malas = tarde.filter((h) => an[h].base && an[h].base.sDir === 0).length;
      const cuando = malas === tarde.length ? "toda la tarde" : malas >= 4 ? "casi toda la tarde" : `a las ${C.horaRef} hs`;
      causas.push([100, `viento del ${dirLabel(b.wd)} en el despegue ${cuando}`]);
    }
    if (b && b.sVel < 1) causas.push([90 * (1 - b.sVel) + 1, `viento fuerte en el despegue (${Math.round(b.ws)} km/h)`]);
    if (a.rachaFuerte) causas.push([95, `rachas de ${Math.round(a.H.sup.gust)} km/h en el suelo`]);
    if (a.partes.lluvia < 1) causas.push([80 * (1 - a.partes.lluvia) + 1, `lluvia (${fmt1(a.mm)} mm)`]);
    if (a.cubierto) causas.push([85, "cielo cubierto"]);
    else if (a.partes.nubes < 0.9) {
      const s = a.H.sup;
      const capa = [["bajas", s.cl], ["medias", s.cm], ["altas", s.ch]].filter((c) => esNum(c[1])).sort((x, y) => y[1] - x[1])[0];
      causas.push([30 * (1 - a.partes.nubes), capa ? `mucha nubosidad (${capa[0]} ${Math.round(capa[1])}%)` : "mucha nubosidad"]);
    }
    if (a.partes.viento < 0.9) causas.push([30 * (1 - a.partes.viento), "viento en altura no útil"]);
    if (a.partes.sondeo < 1) causas.push([20, "capa poco inestable"]);
    if (a.partes.techo < 1) causas.push([20 * (1 - a.partes.techo), `techo bajo (${fmtM(a.techo.z)})`]);
    causas.sort((x, y) => y[0] - x[0]);
    const top = causas.slice(0, 2).map((c) => c[1]);
    let txt = `<b>No volable:</b> ${top.length ? cap(top.join(" y ")) : "suma de factores parciales"}.`;
    // Aprovechable: el mejor tramo con % ≥ 30
    let hMax = hs[0];
    hs.forEach((h) => { if (an[h].pct > an[hMax].pct) hMax = h; });
    if (an[hMax].pct >= 30) {
      let i0 = hMax, i1 = hMax;
      while (an[i0 - 1] && an[i0 - 1].pct >= 30) i0--;
      while (an[i1 + 1] && an[i1 + 1].pct >= 30) i1++;
      let tMax = 0;
      for (let h = i0; h <= i1; h++) tMax = Math.max(tMax, termicaPlena(an[h]));
      const debil = tMax < U.termicaBuena ? ", con térmica débil" : "";
      txt += ` <b>Aprovechable:</b> ${enRango(i0, i1)} (${an[hMax].pct}%)${debil}.`;
    } else {
      txt += " Nada aprovechable.";
    }
    return txt;
  }

  function analizarTodo(A) {
    const R = {};
    C.lugares.forEach((L) => {
      R[L.id] = {};
      A.dias.forEach((f) => {
        const an = {};
        for (let h = C.horaIni; h <= C.horaFin; h++) {
          const a = analizarHora(L, A, f, h);
          if (a) an[h] = a;
        }
        R[L.id][f] = { an, resumen: resumenDia(an, A.lugares[L.id], f), motivo: motivoNoVolable(an) };
      });
    });
    return R;
  }

  // -------------------------------------------------------------------
  // Formatos
  // -------------------------------------------------------------------
  const nf1 = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const nf0 = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
  function fmt1(x) { return esNum(x) ? nf1.format(x) : "—"; }
  function fmtM(z) { return esNum(z) ? `${nf0.format(Math.round(z / 100) * 100)} m` : "—"; }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  const etiquetaTecho = (t) => (t.tipo === "cumulos" ? "Base nube" : "Techo");
  const fmtVolable = (z) => (esNum(z) ? fmtM(z) : "sin térmica útil");
  function fmtTecho(t) {
    switch (t.tipo) {
      case "cumulos": return fmtM(t.z);
      case "validado": return fmtM(t.z);
      case "humedo": return `${fmtM(U.techoBuscarHasta)} o más (aire húmedo en altura)`;
      case "azul": return `${fmtM(t.z)} (térmica azul)`;
      default: return "sin techo útil";
    }
  }
  const hue = (pct) => Math.round(Math.max(0, Math.min(100, pct)) * 1.2);

  // API para pruebas en Node
  const API = {
    mediana, angDiff, dirLabel, aUV, deUV, rocio, pendiente, calcularTecho, calcularSondeo,
    procesar, analizarHora, analizarTodo, resumenDia, urlModelo, variables, fmtTecho, fmtM,
  };
  root.PT = API;
  if (typeof module !== "undefined") module.exports = API;
  if (typeof document === "undefined") return;

  // ===================================================================
  // PANTALLA
  // ===================================================================
  const CLAVE = "pronoTermico:v6";
  const S = { A: null, R: null, tab: "resumen", hora: {}, ampliado: {}, cargando: false, errores: {} };
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function hoyAR() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  }
  const DIAS_C = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const DIAS_L = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
  function infoDia(f) {
    const [y, m, d] = f.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const hoy = hoyAR();
    const [hy, hm, hd] = hoy.split("-").map(Number);
    const dif = Math.round((dt - new Date(hy, hm - 1, hd)) / 86400000);
    const corto = dif === 0 ? "Hoy" : dif === 1 ? "Mañana" : dif === -1 ? "Ayer" : `${cap(DIAS_C[dt.getDay()])} ${d}`;
    return { corto, largo: `${DIAS_L[dt.getDay()]} ${d}/${m}`, sub: `${DIAS_C[dt.getDay()]} ${d}/${m}` };
  }
  function diasVisibles() {
    const hoy = hoyAR();
    return S.A ? S.A.dias.filter((f) => f >= hoy) : [];
  }
  // Días hacia atrás (p. ej. "Ayer"), más antiguos primero; van antes de Resumen en las solapas
  function diasAtras() {
    const hoy = hoyAR();
    return S.A ? S.A.dias.filter((f) => f < hoy).sort() : [];
  }

  function firma() {
    return JSON.stringify([C.modelos, C.niveles, C.nivelesAltos, C.dias, C.diasAtras, C.horaIni, C.horaFin, C.modeloSondeo,
      C.lugares.map((l) => [l.id, l.lat, l.lon, l.viento.map((v) => v.hPa), l.techoMinHPa])]);
  }
  function leerCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CLAVE) || "null");
      return c && c.firma === firma() ? c : null;
    } catch (e) { return null; }
  }
  function guardarCache(A, errores) {
    try { localStorage.setItem(CLAVE, JSON.stringify({ firma: firma(), A, errores })); } catch (e) { /* sin espacio */ }
  }

  // ---------- Estado / progreso ----------
  function htmlEstado(hechos, estado, msg) {
    const total = C.modelos.length;
    const lista = C.modelos.map((m) => {
      const e = estado[m];
      const ic = e === "ok" ? "✓" : e === "error" ? "✗" : e === "bajando" ? "…" : "·";
      return `<span class="m m-${e}">${NOMBRE_MODELO[m] || m} ${ic}</span>`;
    }).join("");
    return `<div class="prog"><div class="prog-t">Descargando modelos ${hechos}/${total}${msg ? " · " + esc(msg) : ""}</div>
      <div class="barra"><i style="width:${(100 * hechos) / total}%"></i></div><div class="ms">${lista}</div></div>`;
  }
  function htmlEstadoListo() {
    const A = S.A;
    const hhmm = (t) => new Date(t).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ });
    const errs = Object.keys(S.errores || {});
    const viejo = Date.now() - A.creado > C.cacheMinutos * 60000;
    const prox = A.proxima ? ` · Próx. actual. recom.: ${hhmm(A.proxima)}hs` : "";
    return `<div class="listo"><span>Datos de ${hhmm(A.creado)}hs${viejo ? " (viejos)" : ""}${prox}</span>
      <button class="btn-sec" data-act="actualizar" ${S.cargando ? "disabled" : ""}>Actualizar</button></div>
      ${errs.length ? `<div class="errs">Sin datos de ${errs.map((m) => `${NOMBRE_MODELO[m] || m} (${esc(S.errores[m])})`).join(", ")}.</div>` : ""}
      ${!A.modelos.includes(C.modeloSondeo) ? `<div class="errs">GFS no respondió: el techo y el sondeo usan la mediana de los demás modelos.</div>` : ""}`;
  }

  async function actualizar() {
    if (S.cargando) return;
    S.cargando = true;
    const est = $("#estado");
    const prev = S.A ? htmlEstadoListo() : "";
    est.innerHTML = htmlEstado(0, Object.fromEntries(C.modelos.map((m) => [m, "espera"])));
    try {
      // Adelanto: con 5 de 7 modelos ya se muestran los resultados; al terminar se completan
      const adelanto = (okParcial) => {
        const Ap = procesar(okParcial);
        Ap.api = { paga: Object.values(okParcial).filter((r) => r.api === "paga").length, total: Object.keys(okParcial).length };
        Ap.proxima = S.A && S.A.proxima;
        S.A = Ap;
        S.R = analizarTodo(S.A);
        render();
      };
      const { ok, err } = await descargarTodo((h, e, msg) => { est.innerHTML = htmlEstado(h, e, msg); }, adelanto);
      if (!Object.keys(ok).length) {
        const detalle = Object.entries(err).map(([m, e]) => `${NOMBRE_MODELO[m] || m}: ${esc(e)}`).join("<br>");
        est.innerHTML = `<div class="error-total"><b>No se pudieron obtener datos de Open-Meteo.</b><br>${detalle}
          <br><button class="btn" data-act="actualizar">Reintentar</button></div>` + (S.A ? `<div class="errs">Se muestran los datos anteriores.</div>` : "");
        S.cargando = false;
        if (S.A) render();
        return;
      }
      S.A = procesar(ok);
      const nPaga = Object.values(ok).filter((r) => r.api === "paga").length;
      S.A.api = { paga: nPaga, total: Object.keys(ok).length };
      try { S.A.proxima = await proximaActualizacion(); } catch (e) { S.A.proxima = null; }
      S.errores = err;
      S.R = analizarTodo(S.A);
      guardarCache(S.A, err);
    } catch (e) {
      est.innerHTML = `<div class="error-total"><b>Error al procesar los datos:</b> ${esc(e.message)}
        <br><button class="btn" data-act="actualizar">Reintentar</button></div>${prev}`;
      S.cargando = false;
      return;
    }
    S.cargando = false;
    render();
  }

  // ---------- Vistas ----------
  function pieVersion() {
    const el = document.querySelector(".version");
    if (!el) return;
    if (!el.dataset.base) el.dataset.base = el.textContent.trim();
    const a = S.A && S.A.api;
    const txt = !a ? "" : a.paga === a.total ? " · API paga" : a.paga === 0 ? " · API gratis" : ` · API paga ${a.paga}/${a.total}`;
    el.textContent = el.dataset.base + txt;
    const est = document.getElementById("clave-estado");
    if (est) est.textContent = claveApi() ? "Hay una clave guardada en este teléfono." : "Sin clave: se usa la API gratuita.";
  }

  function render() {
    pieVersion();
    if (!S.A) return;
    if (!S.cargando) $("#estado").innerHTML = htmlEstadoListo();
    const dias = diasVisibles();
    const atras = diasAtras();
    if (S.tab !== "resumen" && !dias.includes(S.tab) && !atras.includes(S.tab)) S.tab = "resumen";
    const botonDia = (f) => `<button data-act="tab" data-tab="${f}" class="${S.tab === f ? "on" : ""}">${infoDia(f).corto}</button>`;
    const tabs = $("#tabs");
    tabs.innerHTML = atras.map(botonDia)
      .concat(`<button data-act="tab" data-tab="resumen" class="${S.tab === "resumen" ? "on" : ""}">Resumen</button>`)
      .concat(dias.map(botonDia))
      .join("");
    // Resumen arranca pegado a la izquierda: "Ayer" queda oculto y se ve deslizando el dedo
    if (S.tab === "resumen") {
      const rb = tabs.querySelector('[data-tab="resumen"]');
      if (rb) tabs.scrollLeft = rb.offsetLeft;
    }
    $("#vista").innerHTML = S.tab === "resumen" ? htmlResumen(dias) : htmlDia(S.tab);
  }

  // % mostrado de un lugar: promedio del % de las horas de C.horasPct (p. ej. 13, 14 y 15 hs)
  function pctProm(an) {
    const hrs = C.horasPct && C.horasPct.length ? C.horasPct : [C.horaRef];
    const v = hrs.map((h) => an[h] && an[h].pct).filter(esNum);
    if (!v.length) return an[C.horaRef] ? an[C.horaRef].pct : 0;
    return Math.round(v.reduce((s, x) => s + x, 0) / v.length);
  }

  function ordenados(f) {
    return C.lugares
      .map((L) => { const an = S.R[L.id] && S.R[L.id][f] && S.R[L.id][f].an; const a = an && an[C.horaRef];
        return { L, a, pm: a ? pctProm(an) : null }; })
      .sort((x, y) => (esNum(y.pm) ? y.pm : -1) - (esNum(x.pm) ? x.pm : -1));
  }

  function htmlResumen(dias) {
    const filas = dias.map((f) => {
      const d = infoDia(f);
      const chips = ordenados(f).map(({ L, a, pm }) => a
        ? `<span class="chip" style="--h:${hue(pm)}" data-act="lugar" data-tab="${f}" data-l="${L.id}">${esc(L.nombre)}${L.extra ? ` <i class="ex">extra</i>` : ""} <b>${pm}</b></span>`
        : `<span class="chip sd" data-act="lugar" data-tab="${f}" data-l="${L.id}">${esc(L.nombre)} —</span>`).join("");
      return `<li><button class="dia-fila" data-act="tab" data-tab="${f}">
        <span class="dia-n">${d.corto}<small>${d.sub}</small></span><span class="chips">${chips}</span></button></li>`;
    }).join("");
    return `<h2 class="tit">Próximos ${dias.length} días</h2>
      <p class="nota">% de vuelo por lugar, de mayor a menor. Tocá un día o un lugar para ver el detalle.</p>
      <ol class="dias">${filas}</ol>${htmlExtras()}`;
  }

  function htmlDia(f) {
    const d = infoDia(f);
    const cards = ordenados(f).map(({ L }) => htmlTarjeta(L, f)).join("");
    return `<h2 class="tit">${d.largo}</h2>${cards}`;
  }

  function htmlTimeline(L, f, hSel) {
    const an = S.R[L.id][f].an;
    let out = "";
    for (let h = C.horaIni; h <= C.horaFin; h++) {
      const a = an[h];
      out += a
        ? `<button class="th ${h === hSel ? "sel" : ""}" style="--h:${hue(a.pct)}" data-act="hora" data-l="${L.id}" data-f="${f}" data-h="${h}" title="${h} hs: ${a.pct}%"><b>${h}</b><span>${a.pct}</span></button>`
        : `<span class="th sd"><b>${h}</b><span>—</span></span>`;
    }
    return `<div class="timeline" aria-label="Evolución por hora">${out}</div>`;
  }

  function htmlTarjeta(L, f) {
    const D = S.R[L.id] && S.R[L.id][f];
    const a15 = D && D.an[C.horaRef];
    if (!a15) {
      return `<section class="card" id="card-${L.id}"><header class="card-h"><div class="pct sd">—</div>
        <div><h3>${esc(L.nombre)}</h3><div class="sub">Sin datos para este día</div></div></header></section>`;
    }
    const pm = pctProm(D.an);
    const k = `${L.id}|${f}`;
    const hSel = S.hora[k] || C.horaRef;
    const a = D.an[hSel] || a15;
    const plegado = pm < 50 && !S.ampliado[k];
    const head = `<header class="card-h">
      <div class="pct" style="--h:${hue(pm)}">${pm}<small>%</small></div>
      <div class="card-t"><h3>${esc(L.nombre)}</h3>
        <span class="sub">${etiquetaTecho(a15.techo)}: ${fmtTecho(a15.techo)} · Altura volable: ${fmtVolable(a15.zVol)} · confianza ${a15.conf.nivel} · ${a15.conf.n} modelos</span></div></header>`;

    if (plegado) {
      return `<section class="card baja" id="card-${L.id}">${head}
        <p class="motivo">${D.motivo}</p>
        ${htmlTimeline(L, f, null)}
        <button class="btn-sec ancho" data-act="ampliar" data-k="${k}">Ver detalle</button></section>`;
    }
    return `<section class="card" id="card-${L.id}">${head}
      ${htmlTimeline(L, f, hSel)}
      ${htmlDetalle(L, a, D.resumen, filasFijas(D))}
      ${pm < 50 ? `<button class="btn-sec ancho" data-act="plegar" data-k="${k}">Ocultar detalle</button>` : ""}
    </section>`;
  }

  // La tabla muestra la velocidad del aire (como SkySight) o el ascenso neto del parapente
  const valorTermica = (neta) => (U.termicaMostrar === "neta" ? neta : Math.max(0, neta + U.hundimientoParapente));

  function flecha(wd) {
    if (!esNum(wd)) return "";
    return `<svg class="flecha" viewBox="0 0 24 24" style="transform:rotate(${Math.round((wd + 180) % 360)}deg)" aria-hidden="true"><path d="M12 2l6 9h-4v11h-4V11H6z"/></svg>`;
  }

  function htmlResumenDia(r) {
    const fr = r.map(([b, t]) => `<b>${esc(b)}</b>${esc(t)}`).join(" ");
    return `<div class="resumen"><p><span class="etq etq-resto">Resumen del día</span> ${fr}</p></div>`;
  }

  // Niveles (presiones) a mostrar en la tabla, iguales para TODAS las horas del día:
  // de un nivel por encima del techo máximo del día hasta el más bajo sobre el terreno.
  // Así la tabla tiene siempre el mismo alto y el sondeo no salta al deslizar el dedo.
  function filasFijas(D) {
    const hrs = Object.keys(D.an).map(Number).filter((h) => D.an[h]);
    if (!hrs.length) return [];
    const elev = D.an[hrs[0]].elev;
    const refZ = {};
    hrs.forEach((h) => (D.an[h].H.niv || []).forEach((n) => {
      if (esNum(n.z) && esNum(n.p)) refZ[n.p] = Math.max(esNum(refZ[n.p]) ? refZ[n.p] : -Infinity, n.z);
    }));
    const zTope = Math.max(...hrs.map((h) => D.an[h].techo.z));
    let ps = Object.keys(refZ).map(Number)
      .filter((p) => refZ[p] > elev + 50)      // sobre el terreno
      .sort((a, b) => refZ[b] - refZ[a]);       // de mayor a menor altura
    const iTope = ps.findIndex((p) => refZ[p] <= zTope + 1); // primer nivel en/bajo el techo máx
    if (iTope > 0) ps = ps.slice(iTope - 1);    // incluye un nivel por encima del techo máx
    return ps;
  }

  function htmlDetalle(L, a, resumen, ps) {
    const nombres = { despegue: "Despegue", viento: "Viento", sondeo: "Sondeo", techo: "Techo", nubes: "Nubes", lluvia: "Lluvia" };
    const chips = Object.keys(nombres).map((k) => {
      const n = k === "sondeo" ? nivelSondeo(a.sondeo) : nivelParte(a.partes[k] ?? 1);
      const h = n === "bien" ? 110 : n === "medio" ? 50 : 5;
      return `<span class="parte" style="--h:${h}">${nombres[k]} <span class="emo">${U.emojis[n]}</span></span>`;
    }).join("");
    // Siempre presente (misma altura en todas las horas) para que el sondeo no salte al deslizar
    const nota = `<div class="viendo">Viendo las ${a.hora} hs · ${a.pct}%</div>`;

    // Tabla: lista fija de niveles del día (misma cantidad de filas en todas las horas),
    // con los datos de ESTA hora; la línea del techo se ubica según el techo de la hora.
    const evalPorP = {};
    a.evals.forEach((e) => { if (e.p) evalPorP[e.p] = e; });
    const nivPorP = {};
    (a.H.niv || []).forEach((n) => { if (esNum(n.p)) nivPorP[n.p] = n; });
    const lista = ps && ps.length ? ps : filasFijas({ an: { [a.hora]: a } });
    let filas = "", sepPuesto = false;
    lista.forEach((p) => {
      const n = nivPorP[p] || { p };
      const z = esNum(n.z) ? n.z : null;
      if (!sepPuesto && (z === null || z <= a.techo.z + 1)) {
        filas += `<tr class="sep"><td colspan="7">${etiquetaTecho(a.techo)}: ${fmtTecho(a.techo)} · Altura volable: ${fmtVolable(a.zVol)}</td></tr>`;
        sepPuesto = true;
      }
      const e = evalPorP[p];
      const punto = e && e.evaluado
        ? `<i class="pt" style="--h:${hue(100 * e.s)}" title="${Math.round(100 * e.s)}% · útiles: ${esc(e.dirs)} · máx ${e.max} km/h"></i>` : "";
      const arriba = z !== null && z > a.techo.z + 1;
      filas += `<tr class="${arriba ? "arriba" : ""}"><td>${punto}${esNum(z) ? fmtM(z) : "—"}</td>
        <td>${esNum(n.ws) ? Math.round(n.ws) : "—"}</td>
        <td>${esNum(n.T) ? Math.round(n.T) + "°" : "—"}</td>
        <td>${esNum(n.RH) ? Math.round(n.RH) + "%" : "—"}</td>
        <td><span class="dir">${flecha(n.wd)}${dirLabel(n.wd)}</span></td>
        <td class="nub"${esNum(n.cc) ? ` style="--a:${(Math.max(0, Math.min(100, n.cc)) / 100).toFixed(2)}"` : ""}>${esNum(n.cc) ? Math.round(n.cc) + "%" : ""}</td>
        <td class="term">${esNum(a.termicas[p]) ? fmt1(Math.round(valorTermica(a.termicas[p]) * 10) / 10 || 0) : ""}</td></tr>`;
    });
    if (!sepPuesto) filas += `<tr class="sep"><td colspan="7">${etiquetaTecho(a.techo)}: ${fmtTecho(a.techo)} · Altura volable: ${fmtVolable(a.zVol)}</td></tr>`;
    const s = a.H.sup;
    // El despegue se juzga con el viento de superficie, así que su punto va siempre en la fila del suelo
    const puntoSuelo = a.base
      ? `<i class="pt" style="--h:${hue(100 * a.base.s)}" title="${Math.round(100 * a.base.s)}% · útiles: ${esc(a.base.dirs)} · máx ${a.base.max} km/h"></i>` : "";
    filas += `<tr class="suelo"><td>${puntoSuelo}${fmtM(a.elev)} <span class="tag">suelo</span></td>
      <td>${esNum(s.ws) ? Math.round(s.ws) : "—"}${esNum(s.gust) ? ` <small class="racha">r ${Math.round(s.gust)}</small>` : ""}</td>
      <td>${esNum(s.T) ? Math.round(s.T) + "°" : "—"}</td><td>${esNum(s.RH) ? Math.round(s.RH) + "%" : "—"}</td>
      <td><span class="dir">${flecha(s.wd)}${dirLabel(s.wd)}</span></td><td class="nub"></td><td></td></tr>`;


    return `<div class="det">${nota}<div class="partes">${chips}</div>
      <table class="perfil"><thead><tr><th>Altura</th><th>Viento<small>km/h</small></th><th>Temp</th><th>Hum</th><th>Dir</th><th class="nub">Nubes</th><th class="term">Term.<small>m/s</small></th></tr></thead><tbody>${filas}</tbody></table>
      ${htmlResumenDia(resumen)}
      <div class="sondeo">${svgSondeo(a)}
      <div class="leyenda"><span class="lt">— temperatura</span><span class="ltd">— rocío</span><span class="lpa">··· aire del suelo subiendo</span><span>derecha: hasta 10 km</span></div></div></div>`;
  }

  let contadorSvg = 0;

  // Dirección del viento en todas las alturas disponibles: suelo + niveles medianos + niveles altos
  function flechasViento(a, zMax) {
    const lista = [[a.elev, a.H.sup.wd]];
    a.H.niv.forEach((n) => { if (esNum(n.z) && n.z > a.elev + 10) lista.push([n.z, n.wd]); });
    (a.H.altos || []).forEach((v) => lista.push([v[0], v[3]]));
    return lista.filter((f) => esNum(f[0]) && esNum(f[1]) && f[0] <= zMax).sort((p, q) => p[0] - q[0]);
  }
  // Flechas hacia donde sopla; si dos quedan a menos de 11 px se dibuja solo la primera (no se enciman)
  function dibujarFlechas(lista, x, Y) {
    let ultimaY = Infinity;
    return lista.filter(([z]) => { const y = Y(z); if (ultimaY - y < 11) return false; ultimaY = y; return true; })
      .map(([z, wd]) => `<path class="fl" d="M0,-4.5 L3.2,0.3 L1.1,0.3 L1.1,4.5 L-1.1,4.5 L-1.1,0.3 L-3.2,0.3 Z" transform="translate(${x},${Y(z).toFixed(1)}) rotate(${Math.round((wd + 180) % 360)})"/>`).join("");
  }
  // Sondeo inclinado (estilo skew-T simple, sin logaritmos): 2/3 izquierdos con detalle hasta 5.500 m
  function svgSondeo(a) {
    const pts = a.ptsMed;
    if (pts.length < 2) return "";
    const W = 340, Hh = 190, ml = 36, mt = 6, mb = 16;
    const mr = 114; // el tercio derecho es para el sondeo completo
    const id = `cl${++contadorSvg}`;
    const z0 = Math.floor(a.elev / 500) * 500, z1 = 5500;
    const SK = 8; // °C de inclinación por km
    const xv = (T, z) => T + (SK * (z - z0)) / 1000;
    const vis = pts.filter((p) => p.z <= z1 + 300);
    const xsAll = vis.flatMap((p) => [xv(p.T, p.z), xv(p.Td, p.z)]);
    let xmin = Math.floor((Math.min(...xsAll) - 3) / 5) * 5, xmax = Math.ceil((Math.max(...xsAll) + 3) / 5) * 5;
    const X = (T, z) => ml + ((xv(T, z) - xmin) / (xmax - xmin)) * (W - ml - mr);
    const Y = (z) => mt + (1 - (z - z0) / (z1 - z0)) * (Hh - mt - mb);
    let g = "", txt = "";
    for (let z = Math.ceil(z0 / 1000) * 1000; z <= z1; z += 1000) {
      g += `<line x1="${ml}" x2="${W - mr}" y1="${Y(z)}" y2="${Y(z)}" class="gr"/>`;
      txt += `<text x="${ml - 4}" y="${Y(z) + 3}" class="ax" text-anchor="end">${nf0.format(z)}</text>`;
    }
    const tMin = Math.floor((xmin - SK * (z1 - z0) / 1000) / 5) * 5;
    for (let T = tMin; T <= xmax; T += 5) {
      const xa = X(T, z0), xb = X(T, z1);
      if (xb < ml && xa < ml) continue;
      g += `<line x1="${xa}" y1="${Y(z0)}" x2="${xb}" y2="${Y(z1)}" class="iso"/>`;
      if (xa >= ml && xa <= W - mr) txt += `<text x="${xa}" y="${Hh - 4}" class="ax" text-anchor="middle">${T}°</text>`;
    }
    const linea = (k, cls) => `<polyline class="${cls}" points="${vis.map((p) => `${X(p[k], p.z).toFixed(1)},${Y(p.z).toFixed(1)}`).join(" ")}"/>`;
    const T0 = pts[0].T, zs = pts[0].z;
    let zPa = z1;
    for (let i = 1; i < pts.length; i++) {
      if (T0 - (9.8 * (pts[i].z - zs)) / 1000 <= pts[i].T) { zPa = pts[i].z; break; }
    }
    const parcela = `<line class="pa" x1="${X(T0, zs)}" y1="${Y(zs)}" x2="${X(T0 - 9.8 * (zPa - zs) / 1000, zPa)}" y2="${Y(zPa)}"/>`;
    const suelo = `<rect x="${ml}" y="${Y(a.elev)}" width="${W - ml - mr}" height="${Math.max(0, Y(z0) - Y(a.elev))}" class="tierra"/>`;
    const flechasSvg = dibujarFlechas(flechasViento(a, z1).filter((f) => f[0] >= z0), W - mr - 8, Y);
    return `<svg class="svg-sondeo" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Sondeo">
      <defs><clipPath id="${id}"><rect x="${ml}" y="${mt}" width="${W - ml - mr}" height="${Hh - mt - mb}"/></clipPath></defs>
      <g clip-path="url(#${id})">${g}${suelo}${parcela}${linea("Td", "ltd")}${linea("T", "lt")}</g>${flechasSvg}
      ${txt}<text x="${ml + 3}" y="${mt + 9}" class="ax">m</text><text x="${W - mr - 16}" y="${mt + 9}" class="ax" text-anchor="end">mediana de ${a.H.nm} modelos</text>
      ${svgSondeoCompleto(a, W - mr + 18, W - 4, Hh, mt, mb)}</svg>`;
  }

  // Tercio derecho: sondeo completo simplificado hasta 12 km (sin inclinar)
  function svgSondeoCompleto(a, x0, x1, Hh, mt, mb) {
    const pts = a.ptsMed.concat((a.H.altos || []).map((v) => ({ z: v[0], T: v[1], Td: v[2] })))
      .filter((p) => esNum(p.z) && esNum(p.T)).sort((p, q) => p.z - q.z);
    if (pts.length < 2) return "";
    const Z1 = 10000, Tmin = -60, Tmax = 35;
    const X = (T) => x0 + ((Math.max(Tmin, Math.min(Tmax, T)) - Tmin) / (Tmax - Tmin)) * (x1 - x0);
    const Y = (z) => mt + (1 - Math.min(z, Z1) / Z1) * (Hh - mt - mb);
    const zDet0 = Math.floor(a.elev / 500) * 500;
    let g = `<rect x="${x0}" y="${Y(5500).toFixed(1)}" width="${x1 - x0}" height="${(Y(zDet0) - Y(5500)).toFixed(1)}" class="zona"/>`;
    let txt = "";
    [4000, 8000, 10000].forEach((z) => {
      g += `<line x1="${x0}" x2="${x1}" y1="${Y(z).toFixed(1)}" y2="${Y(z).toFixed(1)}" class="gr"/>`;
      txt += `<text x="${x0 + 2}" y="${(Y(z) + (z === 10000 ? 9 : -2)).toFixed(1)}" class="ax">${z / 1000} km</text>`;
    });
    [-50, -25, 0, 25].forEach((T) => {
      g += `<line x1="${X(T).toFixed(1)}" x2="${X(T).toFixed(1)}" y1="${mt}" y2="${Hh - mb}" class="iso"/>`;
      txt += `<text x="${X(T).toFixed(1)}" y="${Hh - 4}" class="ax" text-anchor="middle">${T}°</text>`;
    });
    const linea = (k, cls) => `<polyline class="${cls}" points="${pts.filter((p) => esNum(p[k]) && p.z <= Z1 + 500)
      .map((p) => `${X(p[k]).toFixed(1)},${Y(p.z).toFixed(1)}`).join(" ")}"/>`;
    const fl = dibujarFlechas(flechasViento(a, Z1), x1 - 5, Y);
    return `<line x1="${x0 - 9}" x2="${x0 - 9}" y1="${mt}" y2="${Hh - mb}" class="div"/>${g}${linea("Td", "ltd")}${linea("T", "lt")}${txt}${fl}`;
  }

  // ---------- Lugares extra (guardados en el teléfono) ----------
  const CLAVE_EXTRAS = "pronoTermico:extras";
  const MAX_EXTRAS = 4;
  const LUGARES_FIJOS = C.lugares.slice();
  // Alturas elegibles (en pantalla en metros; por dentro, presión)
  const ALTURAS = [[950, 500], [925, 800], [900, 1000], [875, 1200], [850, 1500], [825, 1800], [800, 2000],
    [775, 2200], [750, 2500], [725, 2800], [700, 3000]];
  const mAlt = (p) => { const x = ALTURAS.find((a) => a[0] === p); return x ? x[1] : Math.round(zISA(p) / 100) * 100; };

  function leerExtras() {
    try { const x = JSON.parse(localStorage.getItem(CLAVE_EXTRAS) || "[]"); return Array.isArray(x) ? x : []; } catch (e) { return []; }
  }
  function guardarExtras(lista) {
    try { localStorage.setItem(CLAVE_EXTRAS, JSON.stringify(lista)); } catch (e) { /* sin espacio */ }
  }
  function aplicarExtras() {
    C.lugares = LUGARES_FIJOS.concat(leerExtras().slice(0, MAX_EXTRAS).map((x) => Object.assign({}, x, { extra: true })));
  }

  // Coordenadas o link de Google Maps → [lat, lon] o null
  function parseUbicacion(txt) {
    const t = decodeURIComponent(String(txt || "")).replace(/\s+/g, " ").trim();
    if (!t) return null;
    const pats = [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
      /[?&](?:q|query|ll|destination|center)=(-?\d+(?:\.\d+)?),\s*\+?(-?\d+(?:\.\d+)?)/,
      /\/(?:place|search|dir)\/(?:[^/]*\/)?(-?\d+(?:\.\d+)?),\s*\+?(-?\d+(?:\.\d+)?)/,
      /^(-?\d+(?:\.\d+)?)\s*[, ;]\s*(-?\d+(?:\.\d+)?)$/];
    for (const p of pats) {
      const m = t.match(p);
      if (m) {
        const lat = +m[1], lon = +m[2];
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return [Math.round(lat * 1e4) / 1e4, Math.round(lon * 1e4) / 1e4];
      }
    }
    return null;
  }
  const esLinkCorto = (t) => /goo\.gl|maps\.app/.test(String(t || ""));

  // Validación común (formulario e importación). Devuelve el lugar limpio o un texto de error.
  function validarExtra(x) {
    if (!x || typeof x !== "object") return "datos inválidos";
    const nombre = String(x.nombre || "").trim().slice(0, 20);
    if (!nombre) return "falta el nombre";
    if (!esNum(+x.lat) || !esNum(+x.lon) || Math.abs(x.lat) > 90 || Math.abs(x.lon) > 180) return "faltan coordenadas válidas";
    const filas = (x.viento || []).map((v) => ({ hPa: +v.hPa, max: Math.round(+v.max), dirs: String(v.dirs || "").split(/\s+/).filter((d) => DIR16.includes(d)).join(" ") }));
    if (!filas.length) return "falta al menos una altura de viento";
    for (const f of filas) {
      if (!C.niveles.includes(f.hPa)) return "hay una altura sin elegir";
      if (!(f.max > 0)) return "falta la velocidad máxima de una altura";
      if (!f.dirs) return `elegí al menos una dirección útil en ${mAlt(f.hPa).toLocaleString("es-AR")} m`;
    }
    if (new Set(filas.map((f) => f.hPa)).size !== filas.length) return "hay dos filas con la misma altura";
    if (!C.niveles.includes(+x.techoMinHPa)) return "falta el techo mínimo";
    filas.sort((a, b) => b.hPa - a.hPa); // la más baja (despegue) primero
    return { id: x.id || `ex${Date.now().toString(36)}`, nombre, lat: +x.lat, lon: +x.lon, techoMinHPa: +x.techoMinHPa, viento: filas };
  }

  // Estado del formulario
  function formDesde(L) {
    return {
      id: L ? L.id : null, nombre: L ? L.nombre : "", ubic: L ? `${L.lat}, ${L.lon}` : "",
      coords: L ? [L.lat, L.lon] : null, elev: null, techo: L ? L.techoMinHPa : 800,
      filas: L ? L.viento.map((v) => ({ hPa: v.hPa, max: v.max, dirs: v.dirs.split(/\s+/) })) : [{ hPa: null, max: 18, dirs: [] }],
      error: "",
    };
  }
  let timerElev = null;
  function buscarElevacion(coords) {
    clearTimeout(timerElev);
    timerElev = setTimeout(async () => {
      const r = await pedir(`https://api.open-meteo.com/v1/elevation?latitude=${coords[0]}&longitude=${coords[1]}`, 8000, 8000);
      const e = r.json && r.json.elevation && r.json.elevation[0];
      if (!S.form || !esNum(e)) return;
      S.form.elev = e;
      // Sugerencia de despegue: primera altura por encima del terreno
      const sug = ALTURAS.find((a) => a[1] >= e - 50);
      if (sug && S.form.filas[0] && S.form.filas[0].hPa === null) S.form.filas[0].hPa = sug[0];
      repintarExtras();
    }, 500);
  }

  function opcionesAltura(sel, conVacio) {
    return (conVacio ? `<option value="">elegir…</option>` : "") +
      ALTURAS.map(([p, m]) => `<option value="${p}"${p === sel ? " selected" : ""}>~${m.toLocaleString("es-AR")} m</option>`).join("");
  }
  function htmlRosa(i, dirs) {
    return `<div class="rosa">${DIR16.map((d, k) => {
      const a = (k * 22.5 * Math.PI) / 180, x = 88 + 72 * Math.sin(a) - 16, y = 86 - 70 * Math.cos(a) - 10;
      return `<button type="button" class="rd${dirs.includes(d) ? " on" : ""}" style="left:${x.toFixed(0)}px;top:${y.toFixed(0)}px" data-act="ex-dir" data-i="${i}" data-d="${d}">${d}</button>`;
    }).join("")}<span class="rc">tocá las<br>útiles</span></div>`;
  }
  function htmlFormExtra() {
    const F = S.form;
    const okUb = F.coords
      ? `<div class="ok">✓ ${F.coords[0]}, ${F.coords[1]}${esNum(F.elev) ? ` · terreno ${fmtM(F.elev)}` : ""}</div>`
      : F.ubic ? `<div class="mal">${esLinkCorto(F.ubic) ? "Los links cortos (maps.app.goo.gl) no se pueden leer: abrilo y copiá el link completo o las coordenadas." : "No se encontraron coordenadas."}</div>` : "";
    const filas = F.filas.map((f, i) => `<div class="nivel">
        <div class="nh"><b>${i === 0 ? "Despegue" : "Altura"}</b>
          <select data-campo="hPa" data-i="${i}">${opcionesAltura(f.hPa, f.hPa === null)}</select>
          <label>máx <input type="number" inputmode="numeric" min="1" max="99" value="${esNum(f.max) ? f.max : ""}" data-campo="max" data-i="${i}"> km/h</label>
          ${F.filas.length > 1 ? `<button type="button" class="quitar" data-act="ex-fila-menos" data-i="${i}">Quitar</button>` : ""}</div>
        ${htmlRosa(i, f.dirs)}</div>`).join("");
    const copiar = C.lugares.filter((L) => L.id !== F.id).map((L) => `<option value="${L.id}">${esc(L.nombre)}</option>`).join("");
    return `<h3>${F.id ? "Editar lugar" : "Nuevo lugar"}</h3>
      <label class="c">Nombre</label><input class="t" maxlength="20" value="${esc(F.nombre)}" data-campo="nombre">
      <label class="c">Ubicación: coordenadas o link de Google Maps</label>
      <input class="t" value="${esc(F.ubic)}" placeholder="-31.405, -64.782" data-campo="ubic">${okUb}
      <label class="c">Copiar parámetros de</label><select class="t" data-campo="copiar"><option value="">—</option>${copiar}</select>
      <label class="c">Techo mínimo</label><select class="t" data-campo="techo">${opcionesAltura(F.techo, false)}</select>
      <label class="c">Viento por altura (la primera es el despegue)</label>${filas}
      ${F.filas.length < 5 ? `<button type="button" class="add chico" data-act="ex-fila-mas">+ Agregar altura</button>` : ""}
      ${F.error ? `<div class="mal">${esc(F.error)}</div>` : ""}
      <div class="btns"><button type="button" class="btn-sec" data-act="ex-cancelar">Cancelar</button>
        <button type="button" class="btn" data-act="ex-guardar">Guardar y calcular</button></div>`;
  }
  function htmlExtras() {
    if (S.form) return `<section class="card extras form" id="extras">${htmlFormExtra()}</section>`;
    const lista = leerExtras().map((x) => S.borrar === x.id
      ? `<div class="conf"><b>¿Eliminar «${esc(x.nombre)}»?</b> Se borra de este teléfono y deja de pronosticarse.
          <div class="btns"><button type="button" class="btn-sec" data-act="ex-borrar-no">No</button>
          <button type="button" class="btn rojo" data-act="ex-borrar-si" data-id="${x.id}">Eliminar</button></div></div>`
      : `<div class="ext"><span><b>${esc(x.nombre)}</b> <small>· ${x.lat}, ${x.lon} · ${x.viento.length} ${x.viento.length === 1 ? "altura" : "alturas"}</small></span>
          <span class="ext-b"><button type="button" class="mini" data-act="ex-editar" data-id="${x.id}">Editar</button>
          <button type="button" class="mini del" data-act="ex-eliminar" data-id="${x.id}">Eliminar</button></span></div>`).join("");
    const n = leerExtras().length;
    return `<section class="card extras" id="extras"><h3>Lugares extra</h3>${lista || `<p class="nota">Todavía no agregaste lugares.</p>`}
      ${n < MAX_EXTRAS ? `<button type="button" class="add" data-act="ex-nuevo">+ Agregar lugar</button>` : ""}
      <div class="ext-io"><button type="button" class="mini" data-act="ex-exportar"${n ? "" : " disabled"}>Exportar</button>
        <button type="button" class="mini" data-act="ex-importar">Importar</button>
        <input type="file" id="ex-archivo" accept=".json,application/json" hidden></div>
      ${S.msgExtras ? `<p class="ok">${esc(S.msgExtras)}</p>` : ""}
      <p class="nota">Se guardan en este teléfono. Máximo ${MAX_EXTRAS} extras.</p></section>`;
  }
  function repintarExtras() {
    const el = document.getElementById("extras");
    if (el) el.outerHTML = htmlExtras();
  }

  // Después de cambiar la lista: si cambian coordenadas o alturas hay que descargar; si no, solo recalcular
  function trasCambioExtras(descargar) {
    const firmaAntes = firma();
    aplicarExtras();
    if (descargar || firma() !== firmaAntes && descargar !== false) {
      render();
      actualizar();
    } else {
      if (S.A) { S.R = analizarTodo(S.A); guardarCache(S.A, S.errores); }
      render();
    }
  }

  function guardarForm() {
    const F = S.form;
    const lugar = validarExtra({ id: F.id, nombre: F.nombre, lat: F.coords && F.coords[0], lon: F.coords && F.coords[1],
      techoMinHPa: F.techo, viento: F.filas.map((f) => ({ hPa: f.hPa, max: f.max, dirs: f.dirs.join(" ") })) });
    if (typeof lugar === "string") { F.error = `No se puede guardar: ${lugar}.`; repintarExtras(); return; }
    const lista = leerExtras();
    const prev = lista.find((x) => x.id === lugar.id);
    const descargar = !prev || prev.lat !== lugar.lat || prev.lon !== lugar.lon ||
      prev.viento.map((v) => v.hPa).join() !== lugar.viento.map((v) => v.hPa).join() || prev.techoMinHPa !== lugar.techoMinHPa;
    if (prev) lista[lista.indexOf(prev)] = lugar; else lista.push(lugar);
    guardarExtras(lista.slice(0, MAX_EXTRAS));
    S.form = null;
    S.msgExtras = prev ? `«${lugar.nombre}» actualizado.` : `«${lugar.nombre}» agregado.`;
    trasCambioExtras(descargar);
  }

  function exportarExtras() {
    const datos = JSON.stringify({ app: "prono7dias", version: 1, extras: leerExtras() }, null, 2);
    const url = URL.createObjectURL(new Blob([datos], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = "prono-extras.json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function importarExtras(archivo) {
    const lector = new FileReader();
    lector.onload = () => {
      let datos;
      try { datos = JSON.parse(lector.result); } catch (e) { S.msgExtras = "El archivo no es válido."; repintarExtras(); return; }
      const lista = (Array.isArray(datos) ? datos : datos.extras || []).map(validarExtra).filter((x) => typeof x === "object");
      const ids = new Set(LUGARES_FIJOS.map((L) => L.id));
      lista.forEach((x, i) => { if (ids.has(x.id)) x.id = `ex${Date.now().toString(36)}${i}`; ids.add(x.id); });
      if (!lista.length) { S.msgExtras = "El archivo no tiene lugares válidos."; repintarExtras(); return; }
      guardarExtras(lista.slice(0, MAX_EXTRAS));
      const k = Math.min(lista.length, MAX_EXTRAS);
      S.msgExtras = k === 1 ? "Importado 1 lugar." : `Importados ${k} lugares.`;
      trasCambioExtras(true);
    };
    lector.readAsText(archivo);
  }

  // Campos del formulario (se guardan en el estado sin repintar, para no perder el teclado)
  document.addEventListener("input", (ev) => {
    const el = ev.target;
    if (!S.form || !el.dataset || !el.dataset.campo) return;
    const c = el.dataset.campo, i = +el.dataset.i;
    if (c === "nombre") S.form.nombre = el.value;
    else if (c === "max") S.form.filas[i].max = el.value === "" ? null : +el.value;
    else if (c === "ubic") {
      S.form.ubic = el.value;
      const co = parseUbicacion(el.value);
      const cambio = JSON.stringify(co) !== JSON.stringify(S.form.coords);
      S.form.coords = co;
      if (cambio) { S.form.elev = null; if (co) buscarElevacion(co); }
      const fb = el.nextElementSibling;
      const nuevo = document.createElement("div");
      nuevo.innerHTML = co ? `<div class="ok">✓ ${co[0]}, ${co[1]}</div>` : el.value ? `<div class="mal">${esLinkCorto(el.value) ? "Los links cortos (maps.app.goo.gl) no se pueden leer: abrilo y copiá el link completo o las coordenadas." : "No se encontraron coordenadas."}</div>` : "";
      if (fb && (fb.classList.contains("ok") || fb.classList.contains("mal"))) fb.remove();
      if (nuevo.firstChild) el.after(nuevo.firstChild);
    }
  });
  document.addEventListener("change", (ev) => {
    const el = ev.target;
    if (el.id === "ex-archivo" && el.files && el.files[0]) { importarExtras(el.files[0]); return; }
    if (!S.form || !el.dataset || !el.dataset.campo) return;
    const c = el.dataset.campo, i = +el.dataset.i;
    if (c === "hPa") { S.form.filas[i].hPa = el.value ? +el.value : null; }
    else if (c === "techo") S.form.techo = +el.value;
    else if (c === "copiar" && el.value) {
      const L = C.lugares.find((x) => x.id === el.value);
      if (L) { S.form.techo = L.techoMinHPa; S.form.filas = L.viento.map((v) => ({ hPa: v.hPa, max: v.max, dirs: v.dirs.split(/\s+/) })); }
      repintarExtras();
    }
  });

  // ---------- Navegación: "atrás" desde un día vuelve al Resumen ----------
  function irATab(tab) {
    const enDia = history.state && history.state.dia;
    if (tab === "resumen") {
      if (enDia) { history.back(); return; } // el popstate muestra el Resumen
    } else if (enDia) {
      history.replaceState({ dia: tab }, "");
    } else {
      history.pushState({ dia: tab }, "");
    }
    S.tab = tab;
    render();
  }
  window.addEventListener("popstate", () => {
    if (S.tab === "resumen") return;
    S.tab = "resumen";
    render();
    window.scrollTo({ top: 0 });
  });

  // ---------- Eventos ----------
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-act]");
    if (!b) return;
    const act = b.dataset.act;
    // Si se acaba de arrastrar el dedo por la barra horaria, el detalle ya se pintó: no repintar la tarjeta
    if (act === "hora" && Date.now() - finBarrido < 600) return;
    if (act === "actualizar") actualizar();
    else if (act === "ex-nuevo") { S.form = formDesde(null); S.msgExtras = ""; repintarExtras(); }
    else if (act === "ex-editar") {
      const L = leerExtras().find((x) => x.id === b.dataset.id);
      if (L) { S.form = formDesde(L); S.msgExtras = ""; if (S.form.coords) buscarElevacion(S.form.coords); repintarExtras(); }
    } else if (act === "ex-cancelar") { S.form = null; repintarExtras(); }
    else if (act === "ex-guardar") guardarForm();
    else if (act === "ex-dir") {
      const f = S.form.filas[+b.dataset.i], d = b.dataset.d;
      f.dirs = f.dirs.includes(d) ? f.dirs.filter((x) => x !== d) : f.dirs.concat(d);
      b.classList.toggle("on");
    } else if (act === "ex-fila-mas") { S.form.filas.push({ hPa: null, max: 20, dirs: [] }); repintarExtras(); }
    else if (act === "ex-fila-menos") { S.form.filas.splice(+b.dataset.i, 1); repintarExtras(); }
    else if (act === "ex-eliminar") { S.borrar = b.dataset.id; S.msgExtras = ""; repintarExtras(); }
    else if (act === "ex-borrar-no") { S.borrar = null; repintarExtras(); }
    else if (act === "ex-borrar-si") {
      const lista = leerExtras().filter((x) => x.id !== b.dataset.id);
      const nombre = (leerExtras().find((x) => x.id === b.dataset.id) || {}).nombre || "";
      guardarExtras(lista);
      S.borrar = null;
      S.msgExtras = `«${nombre}» eliminado.`;
      trasCambioExtras(false);
    } else if (act === "ex-exportar") exportarExtras();
    else if (act === "ex-importar") { const inp = document.getElementById("ex-archivo"); if (inp) { inp.value = ""; inp.click(); } }
    else if (act === "guardar-clave") {
      const v = (document.getElementById("apikey").value || "").trim();
      if (!v) return;
      try { localStorage.setItem(CLAVE_API, v); } catch (e) { /* sin almacenamiento */ }
      document.getElementById("apikey").value = "";
      pagaDeshabilitada = false;
      pieVersion();
      actualizar();
    } else if (act === "borrar-clave") {
      try { localStorage.removeItem(CLAVE_API); } catch (e) { /* sin almacenamiento */ }
      pieVersion();
    }
    else if (act === "tab") {
      irATab(b.dataset.tab);
      window.scrollTo({ top: 0 });
    } else if (act === "lugar") {
      // Desde el resumen: abre el día y baja hasta la tarjeta de ese lugar
      irATab(b.dataset.tab);
      const el = document.getElementById(`card-${b.dataset.l}`);
      const top = document.querySelector(".top");
      if (el) {
        const y = el.getBoundingClientRect().top + window.scrollY - (top ? top.offsetHeight : 0) - 6;
        window.scrollTo({ top: Math.max(0, y) });
        el.classList.remove("resaltar");
        void el.offsetWidth;
        el.classList.add("resaltar");
      } else {
        window.scrollTo({ top: 0 });
      }
    } else if (act === "hora" || act === "ampliar" || act === "plegar") {
      const k = act === "hora" ? `${b.dataset.l}|${b.dataset.f}` : b.dataset.k;
      if (act === "hora") { S.hora[k] = +b.dataset.h; S.ampliado[k] = true; }
      if (act === "ampliar") S.ampliado[k] = true;
      if (act === "plegar") { S.ampliado[k] = false; delete S.hora[k]; }
      const [id, f] = k.split("|");
      const L = C.lugares.find((l) => l.id === id);
      const el = document.getElementById(`card-${id}`);
      if (el && L) el.outerHTML = htmlTarjeta(L, f);
    }
  });

  // ---------- Barrido horizontal: arrastrar el dedo por la barra horaria anima el detalle ----------
  // Repinta en el lugar solo el detalle (tabla + sondeo) de una tarjeta, sin rehacer toda la vista.
  function pintarHoraEn(card, L, f, h) {
    const D = S.R[L.id] && S.R[L.id][f];
    if (!D || !D.an[h]) return;
    S.hora[`${L.id}|${f}`] = h;
    S.ampliado[`${L.id}|${f}`] = true;
    card.querySelectorAll(".timeline .th").forEach((t) => t.classList.toggle("sel", +t.dataset.h === h));
    const det = card.querySelector(".det");
    if (!det) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = htmlDetalle(L, D.an[h], D.resumen, filasFijas(D));
    if (tmp.firstElementChild) det.replaceWith(tmp.firstElementChild);
  }

  let barrido = null, finBarrido = 0;
  function horaBajoX(tl, x) {
    const ths = [...tl.querySelectorAll(".th")].filter((t) => esNum(+t.dataset.h));
    if (!ths.length) return null;
    for (const t of ths) { const r = t.getBoundingClientRect(); if (x >= r.left && x <= r.right) return t; }
    let mejor = null; // fuera de rango: el extremo más cercano
    ths.forEach((t) => { const r = t.getBoundingClientRect(); const d = Math.min(Math.abs(x - r.left), Math.abs(x - r.right)); if (!mejor || d < mejor.d) mejor = { t, d }; });
    return mejor && mejor.t;
  }
  function moverBarrido(x) {
    if (!barrido) return;
    const t = horaBajoX(barrido.tl, x);
    if (!t) return;
    const h = +t.dataset.h;
    if (h === barrido.h) return;
    barrido.h = h;
    pintarHoraEn(barrido.card, barrido.L, barrido.f, h);
  }
  document.addEventListener("pointerdown", (ev) => {
    const t = ev.target.closest && ev.target.closest(".timeline .th");
    if (!t || t.classList.contains("sd")) return;
    const card = t.closest(".card");
    const tl = t.closest(".timeline");
    if (!card || !tl || !card.querySelector(".det")) return; // solo tarjetas expandidas (con detalle)
    const L = C.lugares.find((l) => l.id === t.dataset.l);
    if (!L) return;
    barrido = { card, tl, L, f: t.dataset.f, h: null };
    try { tl.setPointerCapture(ev.pointerId); } catch (e) {}
    moverBarrido(ev.clientX);
  });
  document.addEventListener("pointermove", (ev) => { if (barrido) moverBarrido(ev.clientX); });
  function terminarBarrido() { if (barrido) { finBarrido = Date.now(); barrido = null; } }
  document.addEventListener("pointerup", terminarBarrido);
  document.addEventListener("pointercancel", terminarBarrido);

  // ---------- Inicio ----------
  function iniciar() {
    aplicarExtras();
    // Al recargar siempre se abre el Resumen: se limpia la marca de "día abierto" del historial
    if (history.state && history.state.dia) history.replaceState(null, "");
    pieVersion();
    const c = leerCache();
    if (c) {
      S.A = c.A;
      S.errores = c.errores || {};
      S.R = analizarTodo(S.A);
      render();
    }
    const viejo = !c || Date.now() - c.A.creado > C.cacheMinutos * 60000 || !c.A.dias.includes(hoyAR());
    if (viejo) actualizar();
  }
  iniciar();
})(typeof window !== "undefined" ? window : globalThis);
