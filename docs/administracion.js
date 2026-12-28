/* Intranet Up to Wine — CRM propio: contactos, campañas, plantillas e historial.
 *
 * Se sirve desde https://app.uptowine.cl/intranet.js y lo carga un bloque de tres
 * líneas en el tema de Jumpseller (página uptowine.cl/intranet). Editar aquí y
 * publicar con `bash deploy-intranet.sh`: nada de pegar código en el admin.
 *
 * Entra solo quien tenga sesión de Supabase y profiles.admin = true; sin eso la
 * base no devuelve nada (RLS) y la función 'intranet' responde 403. La llave de
 * abajo es la ANON, pública por diseño: las de verdad (Resend, service role)
 * viven en el servidor.
 *
 * La interfaz es clara a propósito (se trabaja de día y muchas horas); los
 * correos que se ARMAN aquí llevan la marca oscura de Up to Wine.
 */
(function () {
  'use strict';

  var AQUI = typeof document !== 'undefined' ? document.currentScript : null;
  var SB_URL = 'https://oontbdybvewvziamwfcn.supabase.co';
  var SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9vbnRiZHlidmV3dnppYW13ZmNuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ0MTA2MjEsImV4cCI6MjA5OTk4NjYyMX0.tk951I0-1LTCBI7RJGAfZyjB99tHuhY_VgLhdnSLlfw';
  var CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
  var LOGO = 'https://app.uptowine.cl/logo-blanco.png';   // wordmark blanco del kit Crimson (Logos utw/57)
  var MAX_ADJUNTO = 8 * 1024 * 1024;
  var MAX_ADJUNTOS = 3;
  // uptowine.cl/administracion: misma sesión y misma base, solo la vista de los dueños
  var SOLO_ADM = typeof location !== 'undefined' && /^\/administracion/.test(location.pathname);
  // la página nueva reusa la plantilla de /intranet, que carga intranet.js; como intranet.js
  // ya no trae Administración, aquí se cambia por administracion.js (el archivo completo)
  if (SOLO_ADM && typeof cargarAdmin === 'undefined') {
    var adm = document.createElement('script');
    adm.src = (AQUI && AQUI.src ? AQUI.src : 'https://app.uptowine.cl/intranet.js').replace(/intranet\.js(\?.*)?$/, 'administracion.js?v=__VERSION__');   // deploy-intranet.sh pone la hora de publicación: el navegador no se queda con una versión vieja
    (AQUI && AQUI.parentNode ? AQUI.parentNode : document.body).appendChild(adm);   // junto al original: ahí se monta la vista
    return;
  }

  // ==========================================================================
  // 1) Piezas puras (las prueba scripts/test-intranet.js)
  // ==========================================================================

  // 569XXXXXXXX, o '' si no se puede con certeza: un WhatsApp al número
  // equivocado no se deshace.
  function fonoWhatsApp(raw) {
    var d = String(raw || '').replace(/\D/g, '');
    if (d.length === 9 && d.charAt(0) === '9') return '56' + d;
    if (d.length === 11 && d.indexOf('569') === 0) return d;
    return '';
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function personalizar(texto, c) {
    c = c || {};
    // una ficha importada solo con el correo lo trae repetido en «nombre»: se trata como ficha sin nombre
    var nombre = /@/.test(c.nombre || '') ? '' : (c.nombre || '').trim();
    var pila = nombre.split(/\s+/)[0];
    var t = String(texto || '')
      .replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, '{$1}')   // {{nombre}} de los disenos HTML = {nombre}
      .replace(/\{link_baja\}/gi, '%%BAJA%%');  // la Edge Function pone el enlace firmado de cada contacto
    // sin nombre (ficha con solo correo o celular): el saludo se queda sin el hueco, "Hola {nombre}," -> "Hola,";
    // y si el hueco abria la linea, lo que sigue parte con mayuscula: "{nombre}, hoy..." -> "Hoy..."
    if (!pila) t = t.replace(/^\{nombre(_completo)?\},?\s*(.)/gim, function (m, c1, letra) { return letra.toUpperCase(); })
      .replace(/\s*\{nombre(_completo)?\}/gi, '');
    return t
      .replace(/\{nombre\}/gi, pila)
      .replace(/\{nombre_completo\}/gi, nombre || pila)
      .replace(/\{email\}/gi, c.email || '')
      .replace(/\{celular\}/gi, c.celular || '')
      .replace(/\{comuna\}/gi, c.comuna || '')
      .replace(/\{plan\}/gi, c.club_plan || 'tu plan')
      .replace(/\{mes\}/gi, MESES[new Date().getMonth()]);
  }
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  function plata(n) {
    return n == null ? '' : '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function fecha(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function diasDesde(iso) {
    if (!iso) return null;
    return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  }

  // --- marcado del correo -----------------------------------------------------
  var URL_OK = /^https?:\/\/[^\s"'<>]+$/i;
  function enlaceSeguro(url) { return URL_OK.test(String(url || '').trim()) ? String(url).trim() : ''; }

  function enLinea(t) {
    return t
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (_, alt, url) {
        var u = enlaceSeguro(url);
        return u ? '<img src="' + u + '" alt="' + alt + '" style="max-width:100%;border-radius:10px;margin:6px 0">' : '';
      })
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (_, txt, url) {
        var u = enlaceSeguro(url);
        return u ? '<a href="' + u + '" style="color:#F1315B;text-decoration:underline">' + txt + '</a>' : txt;
      })
      .replace(/~~([^~\n]+)~~/g, '<s style="color:#8A8087">$1</s>')   // precio normal tachado
      .replace(/\*\*([^*]+)\*\*/g, '<strong style="color:#ffffff">$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  }

  function cuerpoHtml(texto) {
    var bloques = esc(texto || '').split(/\n{2,}/);
    var salida = [];
    for (var i = 0; i < bloques.length; i++) {
      var b = bloques[i].trim();
      if (!b) continue;
      var boton = b.match(/^\[\[([^|\]]+)\|([^\]]+)\]\]$/);
      if (boton) {
        var u = enlaceSeguro(boton[2]);
        if (!u) continue;
        salida.push(
          '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px auto"><tr><td style="border-radius:999px;background:#E2123F">' +
          '<a href="' + u + '" style="display:inline-block;padding:15px 30px;font-family:\'Archivo\',Helvetica,Arial,sans-serif;font-size:13px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#ffffff;text-decoration:none">' +
          boton[1].trim() + '</a></td></tr></table>');
        continue;
      }
      if (/^---$/.test(b)) { salida.push('<div style="border-top:2px solid #E0B450;width:56px;margin:24px 0"></div>'); continue; }
      if (/^##\s+/.test(b)) {
        salida.push('<h2 style="margin:0 0 14px;font-family:\'Archivo\',Helvetica,Arial,sans-serif;font-weight:800;font-size:26px;line-height:1.1;letter-spacing:-.5px;color:#ffffff">' + enLinea(b.replace(/^##\s+/, '')) + '</h2>');
        continue;
      }
      if (/^[-*]\s+/m.test(b) && b.split('\n').every(function (l) { return /^[-*]\s+/.test(l.trim()) || !l.trim(); })) {
        var items = b.split('\n').filter(function (l) { return l.trim(); })
          .map(function (l) { return '<li style="margin:0 0 7px">' + enLinea(l.replace(/^\s*[-*]\s+/, '')) + '</li>'; }).join('');
        salida.push('<ul style="margin:0 0 16px;padding-left:20px">' + items + '</ul>');
        continue;
      }
      var conFoto = b.match(/^!\[([^\]]*)\]\(([^)]+)\)\s+([\s\S]+)$/);
      if (conFoto && enlaceSeguro(conFoto[2])) {
        salida.push('<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px;width:100%"><tr>' +
          '<td style="width:64px;vertical-align:top;padding-right:12px"><img src="' + enlaceSeguro(conFoto[2]) + '" alt="' + conFoto[1] + '" width="56" style="display:block;width:56px;height:auto;border-radius:8px;background:#fff"></td>' +
          '<td style="vertical-align:middle;font-size:15px;line-height:1.5">' + enLinea(conFoto[3]).replace(/\n/g, '<br>') + '</td></tr></table>');
        continue;
      }
      salida.push('<p style="margin:0 0 15px">' + enLinea(b).replace(/\n/g, '<br>') + '</p>');
    }
    return salida.join('\n');
  }

  function correoHtml(texto, contacto) {
    return '' +
'<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
'<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@700;800&family=Jost:wght@400;500;600&display=swap" rel="stylesheet"></head>' +
/* kit Crimson: fondo negro siempre, carmesi solo en botones, dorado para lo que brilla */
'<body style="margin:0;padding:0;background:#0A0708">' +
'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0A0708;padding:26px 12px">' +
'<tr><td align="center">' +
'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#140E10;border:1px solid #2A2226;border-radius:16px;overflow:hidden">' +
'<tr><td align="center" style="padding:30px 32px 0">' +
'<img src="' + LOGO + '" alt="Up to Wine" width="170" style="display:block;width:170px;max-width:60%;height:auto">' +
'<div style="margin-top:12px;font-family:\'Archivo\',Helvetica,Arial,sans-serif;font-weight:700;font-size:10px;letter-spacing:2.4px;text-transform:uppercase;color:#F1315B">Vinos de autor boutique</div>' +
'</td></tr>' +
'<tr><td style="padding:28px 32px 6px;font-family:\'Jost\',\'Segoe UI\',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6;color:#B5B0B2">' +
cuerpoHtml(personalizar(texto, contacto)) +
'</td></tr>' +
'<tr><td style="padding:10px 32px 28px">' +
'<div style="border-top:1px solid #2A2226;margin-bottom:14px"></div>' +
'<p style="margin:0;font-family:\'Jost\',\'Segoe UI\',Helvetica,Arial,sans-serif;font-size:12px;line-height:1.6;color:#8A8087">' +
'Up to Wine &middot; Vinos de autor boutique<br>' +
'<a href="https://uptowine.cl" style="color:#F1315B;text-decoration:none">uptowine.cl</a> &middot; Instagram @uptowine &middot; WhatsApp +56 9 3173 7400 &middot; ventas@uptowine.cl<br>' +
'Venta de alcohol solo a mayores de 18 a&ntilde;os. Disfruta con moderaci&oacute;n.<br>' +
'<a href="%%BAJA%%" style="color:#8A8087">Darme de baja</a> &middot; o responde con la palabra BAJA y te sacamos de la lista.' +
'</p></td></tr>' +
'</table></td></tr></table></body></html>';
  }

  function correoTexto(texto, contacto) {
    return personalizar(texto, contacto)
      .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$1: $2')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
      .replace(/!\[[^\]]*\]\(([^)]+)\)/g, '')
      .replace(/^##\s+/gm, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/~~([^~\n]+)~~/g, '(antes $1)')
      .trim() + '\n\n—\nUp to Wine · Vinos de autor boutique\nuptowine.cl · Instagram @uptowine · WhatsApp +56 9 3173 7400 · ventas@uptowine.cl\nVenta de alcohol solo a mayores de 18 años. Disfruta con moderación.\nDarme de baja: %%BAJA%%';
  }

  // --- disenos HTML (plantillas hechas fuera): van tal cual, solo se personalizan ---
  function correoHtmlDisenado(html, c) {
    var seguro = {};
    Object.keys(c || {}).forEach(function (k) { seguro[k] = typeof c[k] === 'string' ? esc(c[k]) : c[k]; });
    return personalizar(html, seguro);
  }
  // version en texto plano del diseno, para el respaldo text/plain del correo
  function htmlATexto(html) {
    return String(html || '')
      .replace(/<head[\s\S]*?<\/head>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, function (_, u, t) {
        var tx = t.replace(/<[^>]+>/g, '').trim();
        return tx && /^(https?:|mailto:)/i.test(u) ? tx + ' (' + u + ')' : tx;
      })
      .replace(/<(br|\/p|\/div|\/tr|\/h[1-6]|\/li|\/td)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&middot;/g, '\u00b7').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(n); })
      .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // html y texto de una campana o plantilla, venga del marcado simple o de un diseno HTML
  function correoDe(obj, contacto) {
    return obj.html
      ? { html: correoHtmlDisenado(obj.html, contacto), texto: htmlATexto(personalizar(obj.html, contacto)) }
      : { html: correoHtml(obj.cuerpo, contacto), texto: correoTexto(obj.cuerpo, contacto) };
  }

  // --- resultados de una campana de correo: tasas y veredicto -------------------
  // Referencias de correo comercial (retail/vino): apertura 20-35 %, clic 2-5 %,
  // rebote < 2 %, bajas < 0,5 %. El clic manda: Apple Mail y Gmail inflan aperturas.
  function evaluarCampana(m) {
    m = m || {};
    var enviados = Number(m.enviados || 0), entregados = Number(m.entregados || 0);
    var base = entregados || enviados;
    var pct = function (n) { return base ? Math.round((Number(n || 0) / base) * 1000) / 10 : 0; };
    var r = {
      enviados: enviados, entregados: entregados,
      entrega: enviados ? Math.round((entregados / enviados) * 1000) / 10 : 0,
      apertura: pct(m.abiertos), clic: pct(m.clics),
      rebote: enviados ? Math.round((Number(m.rebotados || 0) / enviados) * 1000) / 10 : 0,
      baja: enviados ? Math.round((Number(m.bajas || 0) / enviados) * 1000) / 10 : 0,
      quejas: Number(m.quejas || 0),
    };
    if (!enviados || (!entregados && !Number(m.abiertos || 0) && !Number(m.clics || 0) && !Number(m.rebotados || 0))) {
      r.nivel = 'sin datos'; r.motivo = 'Todav\u00eda no llegan avisos de Resend para esta campa\u00f1a.';
    } else if (r.rebote > 5 || r.baja > 1 || r.quejas > 0) {
      r.nivel = 'floja'; r.motivo = r.quejas ? 'Alguien la marc\u00f3 como spam: revisa a qui\u00e9n se la mandaste.'
        : r.rebote > 5 ? 'Demasiados rebotes: hay correos malos en la lista.' : 'Demasiadas bajas: el mensaje o la frecuencia no calzaron.';
    } else if (r.clic >= 3 || r.apertura >= 35) {
      r.nivel = 'buena'; r.motivo = r.clic >= 3 ? 'Los clics superan el 3 %, por encima de lo normal en retail.' : 'Apertura muy por encima de lo habitual.';
    } else if (r.clic < 1 && r.apertura < 15) {
      r.nivel = 'floja'; r.motivo = 'Pocas aperturas y casi sin clics: prueba otro asunto u otra hora.';
    } else {
      r.nivel = 'normal'; r.motivo = 'Dentro de lo esperable para un correo comercial.';
    }
    return r;
  }

  // --- cotizacion que llega desde el cotizador (iframe): texto del mensaje ---------
  function cotizacionTexto(d) {
    // cada vino es un parrafo: foto chica (solo en el correo) + nombre + precio; si hay oferta, el normal va tachado
    var items = (d.items || []).map(function (it) {
      var foto = it.imagen ? '![' + it.nombre + '](https://wsrv.nl/?url=' + encodeURIComponent(it.imagen) + '&h=160&output=png) ' : '';
      var precio = it.oferta ? '~~' + plata(it.precio) + '~~ **' + plata(it.oferta) + '**' : (it.precio ? plata(it.precio) : plata(it.total));
      var linea = foto + '**' + it.nombre + '**' + (it.qty > 1 ? ' \u00d7' + it.qty : '');
      if (it.qty > 1 && it.precio) linea += '\n' + precio + ' c/u \u00b7 total **' + plata(it.total) + '**';
      else linea += '\n' + precio;
      return linea;
    }).join('\n\n');
    return '## Tu cotizaci\u00f3n Up to Wine' + (d.numero ? ' ' + d.numero : '') + '\n\n' +
      'Hola {nombre}, te adjuntamos la cotizaci\u00f3n' + (d.numero ? ' **' + d.numero + '**' : '') + ' por **' + plata(d.total) + '**' +
      (d.botellas ? ' (' + d.botellas + ' botella' + (d.botellas === 1 ? '' : 's') + ')' : '') + ':\n\n' +
      items + (d.envio ? '\n\n**Env\u00edo:** ' + plata(d.envio) : '') + '\n\n' +
      (d.pago && d.pago.link
        ? '[[Pagar en l\u00ednea \u00b7 ' + d.pago.nombre + '|' + d.pago.link + ']]\n\nTambi\u00e9n puedes pagar por transferencia: los datos van en el PDF adjunto.\n\n'
        : 'Los datos para pagar por transferencia van en el PDF adjunto.\n\n') +
      'Cualquier duda, responde este mensaje o escr\u00edbenos al +56 9 3173 7400.\n\n\u00a1Salud!\nEquipo Up to Wine';
  }

  // --- oferta armada en el cotizador: mailing para muchos (sin PDF ni link de pago) ---
  // Un parrafo por vino con foto chica, nombre, cepa y valle, precio normal tachado y
  // precio oferta; boton a la tienda y cupon si lo hay. Sirve igual por WhatsApp.
  // --- netos para factura ---------------------------------------------------------
  // El precio de venta trae adentro el IVA (19%) y, en vinos, el ILA (20,5%): los dos se
  // calculan sobre el mismo neto, asi que neto = precio / 1,395 (o / 1,19 sin ILA).
  // Todo en enteros y con el 0,5 hacia arriba, que es como cuadra el SII.
  function netoUnitario(pvp, desc, conIla) {
    var precio = Math.round((Number(pvp) || 0) * (100 - (Number(desc) || 0)) / 100);
    var neto = conIla === false ? Math.round(precio * 100 / 119) : Math.round(precio * 1000 / 1395);
    return { precio: precio, neto: neto };
  }
  // Como lo calcula la factura: los impuestos van sobre la SUMA de netos, no linea por linea.
  // `diferencia` = pesos que el total de la factura se aleja del precio pactado, por redondeo.
  function totalesNetos(lineas) {
    var t = { neto: 0, netoIla: 0, objetivo: 0, lineas: [] };
    (lineas || []).forEach(function (l) {
      var u = netoUnitario(l.pvp, l.desc, l.ila), cant = Number(l.cant) || 0;
      var nl = Math.round(u.neto * cant);
      t.lineas.push({ precio: u.precio, neto: u.neto, netoLinea: nl });
      t.neto += nl; if (l.ila !== false) t.netoIla += nl;
      t.objetivo += Math.round(u.precio * cant);
    });
    t.iva = Math.round(t.neto * 19 / 100);
    t.ila = Math.round(t.netoIla * 205 / 1000);
    t.total = t.neto + t.iva + t.ila;
    t.diferencia = t.total - t.objetivo;
    return t;
  }

  // Lista de precios para Netos = planilla del Emporio + tienda (el catalogo del cotizador).
  // En los enlazados manda el precio MAS CARO (decision del dueño, 07-12-2026); lo visible de la
  // tienda que no esta en la planilla entra con su precio web. Fuera: ocultos, sin precio y lo
  // que no es mercaderia (gift cards, Regala el Club).
  function fusionarPrecios(lista, catalogo) {
    var porId = {}, usados = {};
    (catalogo || []).forEach(function (c) { porId[c.id] = c; });
    var out = (lista || []).map(function (p) {
      var c = p.producto_id ? porId[p.producto_id] : null, web = c ? Number(c.precio) || 0 : 0;
      if (c) usados[c.id] = 1;
      return { id: 'p' + p.id, nombre: p.vina + ' · ' + p.etiqueta, buscar: c ? c.nombre : '', ila: p.ila, pvp: Math.max(p.pvp, web), planilla: p.pvp, web: web || null, producto_id: c ? c.id : null };
    });
    (catalogo || []).forEach(function (c) {
      if (usados[c.id] || c.status === 'disabled' || !(c.precio > 0) || /^\s*(gift card|regala el club)/i.test(c.nombre || '')) return;
      out.push({ id: 't' + c.id, nombre: String(c.nombre).trim(), buscar: c.marca || '', ila: c.tipo !== 'Accesorio', pvp: c.precio, planilla: null, web: c.precio, producto_id: c.id });
    });
    return out;
  }
  // Cotizacion guardada -> lineas del calculador. Va al precio de la tienda, que es el que se le
  // cotizo al cliente (la factura tiene que calzar con la cotizacion); lo que ya no esta, se omite.
  function lineasDeCotizacion(datos, catalogo) {
    var porId = {}; (catalogo || []).forEach(function (c) { porId[c.id] = c; });
    var lineas = ((datos && datos.sel) || []).filter(function (s) { return porId[s.id]; }).map(function (s) {
      var c = porId[s.id];
      return { nombre: String(c.nombre).trim(), pvp: c.precio, cant: Number(s.qty) || 1, desc: Number(s.disc) || 0, ila: c.tipo !== 'Accesorio' };
    });
    // el despacho cobrado tambien se factura: servicio, solo IVA
    if (lineas.length && datos.envio > 0 && !datos.envioGratis) lineas.push({ nombre: 'Despacho', pvp: Number(datos.envio), cant: 1, desc: 0, ila: false, libre: true });
    return lineas;
  }

  function ofertaTexto(d) {
    var items = (d.items || []).map(function (it) {
      var foto = it.imagen ? '![' + it.nombre + '](https://wsrv.nl/?url=' + encodeURIComponent(it.imagen) + '&h=160&output=png) ' : '';
      var meta = [it.cepa, it.valle].filter(Boolean).join(' \u00b7 ');
      var precio = it.oferta ? '~~' + plata(it.precio) + '~~ **' + plata(it.oferta) + '**' + (it.pct ? ' (\u2212' + it.pct + '%)' : '') : '**' + plata(it.precio) + '**';
      return foto + '**' + it.nombre + '**' + (meta ? ' \u00b7 ' + meta : '') + '\n' + precio;
    }).join('\n\n');
    var utm = 'utm_source=crm&utm_medium=correo&utm_campaign=' + encodeURIComponent(String(d.titulo || 'oferta').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'oferta');
    return '## ' + (d.titulo || 'Oferta de la semana') + '\n\n' +
      'Hola {nombre}, elegimos estos vinos con precio especial' + (d.vigencia ? ' **' + d.vigencia.replace(/^(hasta|solo hasta)\s+/i, 'hasta ') + '**' : '') + ':\n\n' +
      items + '\n\n' +
      '[[Ver la oferta en la tienda|https://uptowine.cl/catalogo?' + utm + ']]\n\n' +
      (d.cupon ? 'Usa el cup\u00f3n **' + d.cupon + '** al pagar' + (d.vigencia ? ' (' + d.vigencia + ')' : '') + '.\n\n' : '') +
      'Partidas chicas: cuando se acaban, se acaban. Si quieres que te apartemos alguna, responde este mensaje.\n\n\u00a1Salud!\nEquipo Up to Wine';
  }

  // --- el mismo marcado, en formato WhatsApp -----------------------------------
  // Una plantilla sirve para los dos canales: por WhatsApp el titulo va en
  // *negrita*, las listas con viñeta, los enlaces como "texto: url" y el boton
  // como una linea con la url. Nada de ##, ** ni corchetes.
  function textoWhatsApp(texto) {
    return String(texto || '')
      .replace(/^##\s+(.+)$/gm, function (_, t) { return '*' + t.trim() + '*'; })
      .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
      .replace(/(^|[^*\w])\*([^*\n]+)\*(?=[^*\w]|$)/g, '$1*$2*')
      .replace(/^[ \t]*[-*][ \t]+/gm, '\u2022 ')   // [ \t] y no \s: \s se tragaba la linea en blanco anterior
      .replace(/^\[\[([^|\]]+)\|([^\]]+)\]\]$/gm, '\ud83d\udc49 $1: $2')
      .replace(/~~([^~\n]+)~~/g, '~$1~')             // tachado de WhatsApp
      .replace(/!\[[^\]]*\]\(([^)]+)\)[ \t]*/g, '')  // las fotos no viajan por texto
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1: $2')
      .replace(/^---$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // --- club: estado por fecha del ultimo cobro (MP, Payku y PAT) --------------
  // hasta 35 dias al dia, hasta 75 moroso, despues inactivo. Sin fecha: inactivo.
  function estadoPorFecha(ultimoPago, hoy) {
    if (!ultimoPago) return 'inactivo';
    var dias = Math.floor((new Date(hoy || Date.now()).getTime() - new Date(ultimoPago).getTime()) / 86400000);
    return dias <= 35 ? 'al_dia' : dias <= 75 ? 'moroso' : 'inactivo';
  }
  var ESTADO_CLUB = { al_dia: 'Al día', moroso: 'Moroso', inactivo: 'Inactivo', baja: 'Baja' };

  // RUT chileno: 12.345.678-5 -> 12345678-5, o '' si no calza. Se valida el
  // dígito verificador (módulo 11): sin eso un celular de 9 dígitos pasa por RUT.
  function rutNormalizar(raw) {
    var d = String(raw || '').replace(/[^0-9kK]/g, '').toUpperCase();
    if (!/^[0-9]{7,8}[0-9K]$/.test(d)) return '';
    var cuerpo = d.slice(0, -1), dv = d.slice(-1), suma = 0, mult = 2;
    for (var i = cuerpo.length - 1; i >= 0; i--) { suma += Number(cuerpo[i]) * mult; mult = mult === 7 ? 2 : mult + 1; }
    var r = 11 - (suma % 11), calc = r === 11 ? '0' : r === 10 ? 'K' : String(r);
    return calc === dv ? cuerpo + '-' + dv : '';
  }

  // Export de Payku: una suscripcion por fila. Estatus manda; si no lo trae, la fecha.
  function paykuFila(f, mapa, hoy) {
    var estatus = String(mapa.estatus >= 0 ? f[mapa.estatus] || '' : '').toLowerCase();
    var ultima = mapa.ultima >= 0 ? String(f[mapa.ultima] || '').slice(0, 10) : '';
    var estado = /activ/.test(estatus) ? 'al_dia'
      : /cancel|inactiv|suspend|baja|anul/.test(estatus) ? 'baja'
      : estadoPorFecha(ultima, hoy);
    return {
      canal: 'payku',
      id_externo: String(mapa.sub >= 0 && f[mapa.sub] ? f[mapa.sub] : (mapa.email >= 0 ? f[mapa.email] : '')).trim(),
      email: mapa.email >= 0 ? String(f[mapa.email] || '').trim().toLowerCase() : '',
      nombre: mapa.nombre >= 0 ? String(f[mapa.nombre] || '').trim() : '',
      celular: mapa.celular >= 0 ? String(f[mapa.celular] || '') : '',
      plan: mapa.plan >= 0 ? String(f[mapa.plan] || '') : '',
      monto: mapa.monto >= 0 ? Number(String(f[mapa.monto] || '').replace(/[^0-9.-]/g, '')) || null : null,
      estado: estado,
      ultimo_pago: ultima || null,
      detalle: [estatus, mapa.frecuencia >= 0 ? f[mapa.frecuencia] : ''].filter(Boolean).join(' · '),
    };
  }

  // Cartola Transbank ya procesada (hoja "Transbank datos"): una fila por cobro.
  // Se agrupan los cobros PAT por RUT: cuota actual = ultimo monto, y el estado
  // lo pone la fecha del ultimo cobro.
  function patAgrupar(filas, mapa, hoy) {
    var socios = {};
    filas.forEach(function (f) {
      var rut = rutNormalizar(mapa.rut >= 0 ? f[mapa.rut] : '');
      if (!rut) return;
      if (mapa.canal >= 0 && !/pat/i.test(String(f[mapa.canal] || ''))) return;
      var fecha = String(mapa.fecha >= 0 ? f[mapa.fecha] || '' : '').slice(0, 10);
      var monto = Number(String(mapa.monto >= 0 ? f[mapa.monto] || 0 : 0).replace(/[^0-9.-]/g, '')) || 0;
      var s = socios[rut] = socios[rut] || { rut: rut, primero: fecha, ultimo: '', monto: 0, cobros: 0 };
      s.cobros++;
      if (fecha && fecha < s.primero) s.primero = fecha;
      if (fecha >= s.ultimo) { s.ultimo = fecha; s.monto = monto; }
    });
    return Object.keys(socios).map(function (rut) {
      var s = socios[rut];
      return { canal: 'pat', id_externo: rut, rut: rut, plan: 'Cuota PAT Transdata', monto: s.monto,
        estado: estadoPorFecha(s.ultimo, hoy), alta: s.primero || null, ultimo_pago: s.ultimo || null,
        detalle: s.cobros + ' cobros en la cartola' };
    });
  }

  // --- CSV: importar contactos de otra herramienta ---------------------------
  // Acepta coma o punto y coma, comillas y BOM. Devuelve {cabeceras, filas}.
  function csvLeer(texto) {
    var t = String(texto || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
    if (!t) return { cabeceras: [], filas: [] };
    var sep = (t.split('\n')[0].match(/;/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
    var filas = [], campo = '', fila = [], comillas = false;
    for (var i = 0; i < t.length; i++) {
      var ch = t[i];
      if (comillas) {
        if (ch === '"' && t[i + 1] === '"') { campo += '"'; i++; }
        else if (ch === '"') comillas = false;
        else campo += ch;
      } else if (ch === '"') comillas = true;
      else if (ch === sep) { fila.push(campo.trim()); campo = ''; }
      else if (ch === '\n') { fila.push(campo.trim()); filas.push(fila); fila = []; campo = ''; }
      else campo += ch;
    }
    fila.push(campo.trim());
    filas.push(fila);
    var cabeceras = filas.shift().map(function (h) { return h.toLowerCase(); });
    return { cabeceras: cabeceras, filas: filas.filter(function (f) { return f.join('').trim(); }) };
  }

  // Reconoce las columnas venga de donde venga (Brevo, Mailchimp, Excel a mano).
  function csvMapear(cabeceras) {
    var busca = function (opciones) {
      for (var i = 0; i < cabeceras.length; i++) {
        for (var j = 0; j < opciones.length; j++) if (cabeceras[i].indexOf(opciones[j]) !== -1) return i;
      }
      return -1;
    };
    var m = {
      nombre: busca(['nombre', 'name', 'first']),
      email: busca(['email', 'correo', 'mail']),
      celular: busca(['celular', 'telefono', 'teléfono', 'phone', 'movil', 'móvil', 'whatsapp']),
      etiquetas: busca(['etiqueta', 'tag', 'segmento']),
      rut: busca(['rut']),
      comuna: busca(['comuna', 'municipality', 'ciudad']),
      // Payku
      sub: busca(['suscripción id', 'suscripcion id', 'subscription']),
      estatus: busca(['estatus', 'status', 'estado']),
      plan: busca(['plan']),
      frecuencia: busca(['frecuencia']),
      monto: busca(['monto', 'amount', 'cuota']),
      ultima: busca(['última fecha', 'ultima fecha', 'último cobro', 'ultimo cobro']),
      // Transbank
      canal: busca(['canal']),
      fecha: busca(['fecha']),
    };
    m.tipo = m.sub >= 0 && m.estatus >= 0 ? 'payku'
      : m.rut >= 0 && m.canal >= 0 && m.monto >= 0 ? 'pat'
      : 'contactos';
    return m;
  }

  // --- Bandeja de WhatsApp: una conversación ordenada -------------------------------
  // Lo que pasó por el teléfono (whatsapp_recibidos: el cliente, y el equipo desde el
  // teléfono) más lo que salió por el bot (whatsapp_outbox: respuestas de la bandeja y
  // campañas). El bot no ve sus propios envíos como "recibidos", así que no se repiten.
  var WA_TIPOS = { imagen: '📷 Imagen', audio: '🎤 Audio', video: '🎬 Video', documento: '📄 Documento', sticker: 'Sticker' };
  function mezclarChat(recibidos, salidos) {
    var lista = (recibidos || []).map(function (m) {
      var medio = WA_TIPOS[m.tipo] || '';
      return { lado: m.propio ? 'equipo' : 'cliente', cuando: m.fecha,
        texto: [medio, m.texto].filter(Boolean).join(' · ') || 'Mensaje',
        nota: m.propio ? 'desde el teléfono' : '' };
    }).concat((salidos || []).filter(function (o) { return o.estado !== 'rechazado' || o.por === 'bandeja'; }).map(function (o) {
      var estado = o.estado === 'enviado' ? '✓ enviado' : (o.estado === 'fallido' || o.estado === 'rechazado') ? '⚠️ no salió' + (o.motivo ? ': ' + o.motivo : '') : '⏳ saliendo';
      var quien = o.por === 'bandeja' ? String((o.datos && o.datos.usuario) || 'intranet').split('@')[0] : 'envío de la intranet';
      return { lado: 'equipo', cuando: o.enviado || o.creado, texto: o.texto || '', nota: quien + ' · ' + estado,
        mal: o.estado === 'fallido' || o.estado === 'rechazado' };
    }));
    return lista.sort(function (a, b) { return new Date(a.cuando) - new Date(b.cuando); });
  }
  // "+56 9 1234 5678" para mostrar; lo que no es celular chileno se muestra tal cual
  function fonoBonito(n) {
    n = String(n || '');
    return /^569\d{8}$/.test(n) ? '+56 9 ' + n.slice(3, 7) + ' ' + n.slice(7) : (n ? '+' + n : 'sin número');
  }

  function csvSalida(contactos) {
    var cab = 'nombre,email,celular,origen,etiquetas,compras,total,ultima_compra,baja';
    var comilla = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    return cab + '\n' + contactos.map(function (c) {
      return [c.nombre, c.email, c.celular, (c.origen || []).join(' '), (c.etiquetas || []).join(' '),
        c.n_pedidos, c.total_gastado, c.ultima_compra, c.baja ? 'si' : 'no'].map(comilla).join(',');
    }).join('\n');
  }

  // Literal de arreglo de Postgres para un filtro cs/not.cs: las etiquetas traen espacios y tildes
  function arregloPg(texto) {
    return '{"' + String(texto).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"}';
  }

  function fechaCorta(f) { return f ? f.slice(8, 10) + '-' + f.slice(5, 7) + '-' + f.slice(0, 4) : '—'; }
  // ==ADM== (de aquí hasta el cierre va solo en administracion.js; deploy-intranet.sh lo saca de intranet.js)
  // --- Administración (solo dueños): pagos, facturas, flujo de caja, club y ventas ---------
  // Todo lo que es plata es una fila de adm_movimientos: tipo ingreso|egreso, categoria, fecha
  // (del documento o de la venta), vence, pagado_en (null = pendiente) y origen (manual|web|club).
  var CAT_ING = ['Venta manual', 'Venta web', 'Club', 'Otro ingreso'];
  var CAT_EGR = ['Proveedores de vino', 'Despachos', 'Sueldos y honorarios', 'Arriendo y servicios', 'Comisiones', 'Cuenta del banco', 'Bodega', 'Suscripciones y software', 'Impuestos', 'Marketing', 'Otro gasto'];
  // Gastos mensuales en tres grupos (orden del dueño, 12-12): sueldos, compras con factura y operacionales
  // (comisiones, banco, logística = despachos, bodega, impuestos). Lo que no calza va a compras.
  var GRUPOS_GASTO = [['compras', 'Compras y facturas'], ['sueldos', 'Sueldos'], ['operacionales', 'Gastos operacionales']];
  var CAT_GRUPO = { 'Sueldos y honorarios': 'sueldos', 'Comisiones': 'operacionales', 'Cuenta del banco': 'operacionales', 'Despachos': 'operacionales', 'Bodega': 'operacionales', 'Arriendo y servicios': 'operacionales', 'Impuestos': 'operacionales', 'Suscripciones y software': 'operacionales' };
  function grupoGasto(categoria) { return CAT_GRUPO[categoria || 'Otro gasto'] || 'compras'; }
  // Gastos que Matías pagó con su tarjeta personal y lo que la empresa ya le devolvió (12-12).
  // La devolución es un egreso aparte que NO es gasto ni sale otra vez en el flujo: el gasto ya está contado.
  var MEDIO_DUENO = 'Tarjeta personal Matías', CAT_DEVOLUCION = 'Devolución a Matías';
  function esDevolucion(m) { return m.categoria === CAT_DEVOLUCION; }
  function deudaDueno(movs) {
    var r = { pagado: 0, devuelto: 0, saldo: 0, anios: {} };   // por año: el teléfono viene desde 2018
    (movs || []).forEach(function (m) {
      var v = Number(m.monto) || 0, anio = String(m.pagado_en || m.fecha || '').slice(0, 4), k = esDevolucion(m) ? 'devuelto' : m.medio === MEDIO_DUENO && m.tipo === 'egreso' ? 'pagado' : null;
      if (!k) return;
      r[k] += v; r.anios[anio] = r.anios[anio] || { anio: anio, pagado: 0, devuelto: 0 }; r.anios[anio][k] += v;
    });
    r.saldo = r.pagado - r.devuelto;
    r.anios = Object.keys(r.anios).sort().reverse().map(function (k) { return r.anios[k]; });
    return r;
  }

  // Los n meses 'YYYY-MM' que terminan en `hasta`, del más antiguo al más nuevo
  function mesesHasta(hasta, n) {
    var a = Number(hasta.slice(0, 4)), m = Number(hasta.slice(5, 7)), out = [];
    for (var i = 0; i < n; i++) { out.unshift(a + '-' + (m < 10 ? '0' : '') + m); if (--m < 1) { m = 12; a--; } }
    return out;
  }

  // Flujo de caja: cuenta solo lo PAGADO, en el mes en que se pagó (base caja), por categoría.
  // Balance mensual (12-12): ingresos y gastos según la fecha de la venta o del documento, se hayan pagado o no.
  // Es el resultado del mes; el flujo de caja (abajo) es cuándo entró o salió la plata.
  function balanceMensual(movs, hasta, n) {
    var idx = {}, ac = 0;
    var out = mesesHasta(hasta, n).map(function (m) { return (idx[m] = { mes: m, ingreso: 0, gasto: 0, resultado: 0, acumulado: 0 }); });
    (movs || []).forEach(function (m) {
      var f = idx[String(m.fecha || '').slice(0, 7)], v = Number(m.monto) || 0; if (!f || esDevolucion(m)) return;
      if (m.tipo === 'egreso') f.gasto += v; else f.ingreso += v;
    });
    out.forEach(function (f) { f.resultado = f.ingreso - f.gasto; ac += f.resultado; f.acumulado = ac; });
    return out;
  }
  function flujoCaja(movs, hasta, n) {
    var idx = {}, ac = 0;
    var out = mesesHasta(hasta, n).map(function (m) { return (idx[m] = { mes: m, ingreso: 0, egreso: 0, neto: 0, acumulado: 0, ing: {}, egr: {} }); });
    (movs || []).forEach(function (m) {
      var f = idx[String(m.pagado_en || '').slice(0, 7)], v = Number(m.monto) || 0; if (!f || esDevolucion(m)) return;
      var lado = m.tipo === 'egreso' ? 'egr' : 'ing', cat = m.categoria || (lado === 'egr' ? 'Otro gasto' : 'Otro ingreso');
      f[lado][cat] = (f[lado][cat] || 0) + v;
      if (lado === 'egr') f.egreso += v; else f.ingreso += v;
    });
    out.forEach(function (f) { f.neto = f.ingreso - f.egreso; ac += f.neto; f.acumulado = ac; });
    return out;
  }

  // Ventas de Up to Wine por canal (web, club, manual) según la fecha de la venta, esté cobrada o no.
  // El Emporio no entra aquí: es un negocio aparte.
  function ventasPorMes(movs, hasta, n) {
    var idx = {}, CANAL = { 'Venta web': 'web', 'Club': 'club', 'Venta manual': 'manual' };
    var out = mesesHasta(hasta, n).map(function (m) { return (idx[m] = { mes: m, web: 0, club: 0, manual: 0, total: 0 }); });
    (movs || []).forEach(function (m) {
      var f = idx[String(m.fecha || '').slice(0, 7)], c = CANAL[m.categoria];
      if (!f || !c || m.tipo !== 'ingreso') return;
      f[c] += Number(m.monto) || 0; f.total += Number(m.monto) || 0;
    });
    return out;
  }

  // El Emporio es un negocio aparte (con otro socio): a Up to Wine solo le entra el COSTO de los
  // vinos que se vendieron ahí. Cada mes de adm_emporio_mes pasa al flujo como un ingreso «Emporio».
  function emporioMovs(emporio) {
    return (emporio || []).filter(function (e) { return Number(e.costo_vinos) > 0; }).map(function (e) {
      // ponytail: va con día 01 porque el flujo solo mira el mes
      return { id: 'e' + e.mes, tipo: 'ingreso', categoria: 'Emporio', origen: 'tienda', fecha: e.mes + '-01', pagado_en: e.mes + '-01', monto: Number(e.costo_vinos) };
    });
  }

  // Lo que falta pagar o cobrar: primero lo que vence antes; `vencida` si ya pasó la fecha
  // Compras y gastos por mes del documento (no del pago): por mes, el total de cada categoría y sus facturas.
  function gastosPorMes(movs) {
    var porMes = {};
    (movs || []).forEach(function (m) {
      if (m.tipo !== 'egreso' || !m.fecha || esDevolucion(m)) return;
      var mes = String(m.fecha).slice(0, 7), c = m.categoria || 'Otro gasto', g = porMes[mes] = porMes[mes] || { mes: mes, total: 0, cat: {}, filas: [] };
      g.total += Number(m.monto) || 0; g.cat[c] = (g.cat[c] || 0) + (Number(m.monto) || 0); g.filas.push(m);
    });
    return Object.keys(porMes).sort().reverse().map(function (k) { return porMes[k]; });
  }
  function pendientesAdm(movs, hoy) {
    var r = { lista: [], porPagar: 0, porCobrar: 0, vencidoPagar: 0, vencidoCobrar: 0 };
    (movs || []).forEach(function (m) {
      if (m.pagado_en) return;
      var v = Number(m.monto) || 0, vencida = !!m.vence && m.vence < hoy, pagar = m.tipo === 'egreso';
      r.lista.push(Object.assign({}, m, { vencida: vencida }));
      if (pagar) { r.porPagar += v; if (vencida) r.vencidoPagar += v; } else { r.porCobrar += v; if (vencida) r.vencidoCobrar += v; }
    });
    r.lista.sort(function (a, b) { return (a.vence || '9999') < (b.vence || '9999') ? -1 : (a.vence || '9999') > (b.vence || '9999') ? 1 : 0; });
    return r;
  }

  // Club: cuántos socios por estado, cuota mensual de los que están al día y reparto por plan y canal
  function resumenClub(socios) {
    var r = { al_dia: 0, moroso: 0, inactivo: 0, baja: 0, cuota: 0, planes: [], canales: [], activos: [] }, pl = {}, ca = {};
    (socios || []).forEach(function (c) {
      if (['al_dia', 'moroso', 'inactivo', 'baja'].indexOf(c.club_estado) < 0) return;
      r[c.club_estado]++;
      if (c.club_estado !== 'al_dia') return;
      var v = Number(c.club_monto) || 0, p = c.club_plan || 'Sin plan', k = c.club_canal || 'sin canal';
      r.cuota += v; r.activos.push(c);
      (pl[p] = pl[p] || { nombre: p, n: 0, monto: 0 }).n++; pl[p].monto += v;
      (ca[k] = ca[k] || { nombre: k, n: 0, monto: 0 }).n++; ca[k].monto += v;
    });
    var orden = function (o) { return Object.keys(o).map(function (k) { return o[k]; }).sort(function (a, b) { return b.n - a.n || b.monto - a.monto; }); };
    r.planes = orden(pl); r.canales = orden(ca);
    r.activos.sort(function (a, b) { return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'); });
    return r;
  }

  // --- Club: manda la planilla «club de amigos» (adm_club_socios) y se cruza con las pasarelas ---
  var MODO_CANAL = { REVENIU: 'reveniu', MERCADO: 'mercadopago' };
  function clavesPersona(p) {   // por dónde se reconoce a la misma persona en dos listas: correo, celular (8 dígitos) y RUT
    var k = [], e = String(p.email || '').trim().toLowerCase(), f = String(p.celular || '').replace(/\D/g, '').slice(-8), r = rutNormalizar(p.rut || '');
    if (e) k.push('e:' + e);
    if (f.length === 8) k.push('f:' + f);
    if (r) k.push('r:' + r);
    return k;
  }
  // Mismo nombre aunque uno venga más corto («Leyla Gaibur» y «Leyla Soraya Gaibur Becerra»): todas las
  // palabras del más corto están en el más largo, con al menos dos palabras. Sirve cuando la persona
  // tiene otra ficha (otro correo) en la pasarela.
  function mismoNombre(a, b) {
    var t = function (n) { return String(n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z]+/).filter(function (x) { return x.length > 2; }); };
    var A = t(a), B = t(b), corto = A.length <= B.length ? A : B, largo = corto === A ? B : A;
    return corto.length >= 2 && corto.every(function (x) { return largo.indexOf(x) >= 0; });
  }
  // La planilla es mensual (adm_club_socios, una lista por mes) y se edita en la intranet.
  // estado: '' sin revisar · al_dia · impago · baja (dio de baja ese mes) · nuevo · pausa
  var ESTADOS_SOCIO = [['', 'Sin revisar'], ['al_dia', 'Al día'], ['nuevo', 'Nuevo este mes'], ['impago', 'Impago'], ['pausa', 'En pausa'], ['baja', 'Dio de baja este mes'], ['renuncia', 'Renunció (último mes)']];
  // 'renuncia': su último mes en el club; ese mes sigue sumando (pagó y recibió vinos) y «Preparar» no lo copia al siguiente
  var MODOS_PAGO = ['REVENIU', 'PAT', 'TRANSFE', 'MERCADO', 'PAYKU', 'SIN PAGO'];   // PAT = Transdata
  // Suma a las cuotas del mes: tiene importe y no está impago, en pausa ni de baja
  // Cajas del club: botellas por plan y costo de la caja que lleva cada suscripción (precios del dueño, 11-12-2026)
  // ponytail: precios fijos en el código; si cambian seguido, pasarlos a una tabla editable
  var BOTELLAS_PLAN = { 'gran reserva': 1, 'premium': 1, 'duo': 2, 'duo premium': 2, 'descubridor': 3, 'aficionado': 3, 'conocedor': 3, 'enofilo': 4, 'sommelier': 6 };
  var CAJA = { 1: 810, 2: 1166, 3: 1232, 4: 810 + 1232, 6: 1232 * 2 };   // 4 = caja de 1 + caja de 3; 6 = dos cajas de 3
  // Costo final de una botella: «+ imp» = neto + IVA + ILA (× 1,395); «solo IVA» = × 1,19; «negro» = el precio ya es el final
  var IMPUESTOS_VINO = [['iva_ila', '+ IVA + ILA'], ['iva', '+ solo IVA'], ['negro', 'En negro (final)']];
  function costoVino(v) {
    if (v.costo_neto == null || v.costo_neto === '') return null;
    return Math.round(Number(v.costo_neto) * (v.impuestos === 'iva' ? 1.19 : v.impuestos === 'negro' ? 1 : 1.395));
  }
  // Qué vinos recibió cada plan en el mes (del reparto del cuadro «Distribución mensual») y cuánto cuesta una suscripción
  function planesDelMes(vinos) {
    var r = {}, orden = Object.keys(BOTELLAS_PLAN);
    (vinos || []).forEach(function (v) {
      Object.keys(v.reparto || {}).forEach(function (plan) {
        var g = r[plan] = r[plan] || { plan: plan, vinos: [], costo: 0, sinCosto: 0 };
        var c = costoVino(v);
        g.vinos.push({ nombre: [v.vina, v.etiqueta].filter(Boolean).join(' · '), botellas: v.reparto[plan], costo: c });
        if (c == null) g.sinCosto++; else g.costo += c;
      });
    });
    var llave = function (p) { var i = orden.indexOf(String(p).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')); return i < 0 ? 99 : i; };
    return Object.keys(r).map(function (k) { var g = r[k], b = BOTELLAS_PLAN[orden[llave(k)]]; g.caja = b ? CAJA[b] : 0; return g; })
      .sort(function (x, y) { return llave(x.plan) - llave(y.plan); });
  }
  // Resultado de cada socio en el mes (12-12): lo que pagó menos sus vinos (una botella de cada vino de su plan),
  // su caja, su envío y el armado si corresponde. Los costos que faltan (vino sin costo, envío sin tarifa) se marcan.
  function resultadoSocios(planilla, vinos, facturaEndelivery) {
    var norm = function (x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim(); };
    var planes = {}; planesDelMes(vinos).forEach(function (g) { planes[norm(g.plan)] = g; });
    var dp = despachosClub(planilla, facturaEndelivery), t = { pagado: 0, vinos: 0, caja: 0, envio: 0, armado: 0, costo: 0, resultado: 0, faltan: 0 };
    var filas = dp.porSocio.map(function (f) {
      var p = f.socio, k = norm(p.plan), b = BOTELLAS_PLAN[k], g = planes[k];
      var x = { nombre: p.nombre, plan: p.plan, despacho: p.despacho, pagado: pagaSocio(p) ? Number(p.importe) : 0, estado: p.estado || '',
        vinos: g ? g.costo : null, caja: b ? CAJA[b] : null, envio: f.envio, armado: f.armado };
      x.falta = [g ? (g.sinCosto ? 'vinos sin costo' : '') : 'plan sin vinos', b ? '' : 'plan sin caja', x.envio == null ? 'envío sin tarifa' : ''].filter(Boolean);
      x.costo = (x.vinos || 0) + (x.caja || 0) + (x.envio || 0) + x.armado; x.resultado = x.pagado - x.costo;
      ['pagado', 'vinos', 'caja', 'envio', 'armado', 'costo', 'resultado'].forEach(function (c) { t[c] += x[c] || 0; });
      if (x.falta.length) t.faltan++;
      return x;
    });
    return { filas: filas.sort(function (a, b) { return a.resultado - b.resultado; }), total: t };
  }
  // Precios de compra (13-12): las líneas de las facturas de vino agrupadas por vino de la planilla «Pedidos 2026»;
  // lo que no está en la planilla se agrupa por proveedor + descripción de la factura. Más nueva primero.
  function preciosPorVino(lineas) {
    var g = {};
    lineas.forEach(function (l) {
      var k = l.vino ? 'v|' + l.vino : 'f|' + (l.proveedor || '') + '|' + String(l.descripcion || '').toUpperCase().replace(/\s+/g, ' ').trim();
      var x = g[k] = g[k] || { nombre: l.vino || l.descripcion, vina: l.vino ? l.vina : l.proveedor, enPlanilla: !!l.vino, compras: [], botellas: 0 };
      x.compras.push(l); x.botellas += Number(l.cantidad) || 0;
    });
    return Object.keys(g).map(function (k) {
      var x = g[k], netos = x.compras.map(function (l) { return Number(l.neto_u); });
      x.compras.sort(function (a, b) { return a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0; });
      x.ultima = x.compras[0]; if (!x.enPlanilla) x.nombre = x.ultima.descripcion; x.min = Math.min.apply(null, netos); x.max = Math.max.apply(null, netos);
      return x;
    }).sort(function (a, b) { return a.enPlanilla !== b.enPlanilla ? (a.enPlanilla ? -1 : 1) : String(a.nombre).localeCompare(String(b.nombre), 'es'); });
  }
  // Stock valorizado (13-12): la copia más nueva de la Existencia de la planilla «Pedidos 2026» (tabla adm_stock).
  // Precio de venta = el de la web y, si el producto no está en la web, el PRECIO de la planilla. Costo = lo que
  // cuesta la unidad con impuestos (última factura, o anotado a mano). Una existencia en negativo vale 0.
  // El margen solo cuenta lo que tiene costo y precio: restarle a toda la venta un costo incompleto engaña.
  function stockValorizado(filas) {
    var fecha = (filas || []).reduce(function (m, f) { return f.fecha > m ? f.fecha : m; }, '');
    var cero = function () { return { productos: 0, unidades: 0, costo: 0, venta: 0, margen: 0, sinCosto: 0, sinCostoU: 0, sinPrecio: 0, negativos: 0 }; };
    var r = { fecha: fecha, total: cero(), vino: cero(), accesorio: cero() };
    r.filas = (filas || []).filter(function (f) { return f.fecha === fecha && Number(f.existencia) !== 0; }).map(function (f) {
      var n = Number(f.existencia), u = Math.max(n, 0), web = Number(f.precio_web) || null, pl = Number(f.precio_planilla) || null;
      var x = { id: f.id, tipo: f.tipo === 'accesorio' ? 'accesorio' : 'vino', vino: f.vino, vina: f.vina, anada: f.anada, existencia: n, precio: web || pl, enWeb: !!web, precioPlanilla: pl,
        costo: f.costo_bruto == null ? null : Number(f.costo_bruto), costoNeto: f.costo_neto == null ? null : Number(f.costo_neto), fuente: f.costo_fuente || '' };
      x.costoTotal = x.costo == null ? null : u * x.costo; x.venta = x.precio == null ? null : u * x.precio;
      x.margen = x.costoTotal == null || x.venta == null ? null : x.venta - x.costoTotal;
      [r.total, r[x.tipo]].forEach(function (t) {
        t.productos++; t.unidades += u; t.costo += x.costoTotal || 0; t.venta += x.venta || 0; t.margen += x.margen || 0;
        if (n < 0) t.negativos++;
        if (u > 0 && x.costo == null) { t.sinCosto++; t.sinCostoU += u; }
        if (u > 0 && x.precio == null) t.sinPrecio++;
      });
      return x;
    });
    return r;
  }
  // Copia nueva del stock (botón «Copiar stock de la planilla»): las filas que devuelve la planilla → filas de adm_stock.
  // De la copia anterior se heredan, por vino y añada, el tipo, la viña, la ficha de la web y el costo anotado a mano.
  // El costo de factura se vuelve a buscar (la última compra); el precio web se relee de la tienda (webs = {ficha: precio}).
  function stockCopia(filasPlanilla, anterior, precios, webs, hoy) {
    var num = function (v) { var t = String(v == null ? '' : v).replace(/[^0-9-]/g, ''); return t === '' || t === '-' ? null : Number(t); };
    var llave = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(function (w) {
      return w.length > 1 && !/^\d+$/.test(w) && ['de', 'del', 'la', 'el', 'los', 'las', 'en', 'wines', 'vina', 'blend'].indexOf(w) < 0; }).sort().join(' '); };
    var prev = {}, prevVino = {};
    (anterior || []).forEach(function (f) { prev[f.vino + '|' + (f.anada || '')] = f; (prevVino[f.vino] = prevVino[f.vino] || []).push(f); });
    var porWeb = {}; Object.keys(webs || {}).forEach(function (n) { var k = llave(n); if (!(k in porWeb)) porWeb[k] = n; });
    var ultima = {};   // última compra de cada vino de la planilla
    (precios || []).forEach(function (l) { if (l.vino && (!ultima[l.vino] || l.fecha > ultima[l.vino].fecha)) ultima[l.vino] = l; });
    return (filasPlanilla || []).map(function (p) {
      var n = num(p.existencia), nombre = String(p.nombre || '').trim(), anada = String(p.anada || '').trim() || null;
      if (!nombre || !n) return null;
      var a = prev[nombre + '|' + (anada || '')] || ((prevVino[nombre] || []).length === 1 ? prevVino[nombre][0] : null);
      // ponytail: la planilla no dice cuál fila es accesorio; si el producto es nuevo se reconoce por el nombre. Si un día falla, que la planilla mande el tipo.
      var tipo = a ? a.tipo : /descorchador|aireador|tap[oó]n|^copas?\b|cortagotas|dispensador|^cajas?\b|^bolsas?\b|separador/i.test(nombre) ? 'accesorio' : 'vino';
      var web = a && a.web ? a.web : tipo === 'vino' ? porWeb[llave(nombre)] || null : null;
      var f = ultima[nombre + ' (' + anada + ')'] || ultima[nombre], manual = a && a.costo_bruto != null && !/^Factura /.test(a.costo_fuente || '');
      var costo = manual || (!f && a && a.costo_bruto != null) ? { neto: a.costo_neto, bruto: a.costo_bruto, fuente: a.costo_fuente }
        : f ? { neto: Math.round(f.neto_u), bruto: Math.round(f.bruto_u), fuente: 'Factura ' + f.folio + ' del ' + fechaCorta(f.fecha) } : { neto: null, bruto: null, fuente: null };
      return { fecha: hoy, fila: Number(p.fila) || null, tipo: tipo, vino: nombre, vina: a ? a.vina : tipo === 'accesorio' ? 'Accesorios' : null, anada: anada, existencia: n,
        precio_planilla: num(p.precio) || null, precio_web: webs && web && webs[web] > 0 ? webs[web] : a ? a.precio_web : null, web: web,
        costo_neto: costo.neto, costo_bruto: costo.bruto, costo_fuente: costo.fuente };
    }).filter(Boolean);
  }
  function cajasClub(planilla) {   // todos los de la lista del mes que reciben vinos (no de baja ni en pausa)
    var r = { planes: {}, socios: 0, botellas: 0, total: 0, sinPlan: [] };
    (planilla || []).forEach(function (p) {
      if (['pausa', 'baja'].indexOf(p.estado || '') >= 0) return;
      var k = String(p.plan || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim(), b = BOTELLAS_PLAN[k];
      if (!b) { r.sinPlan.push(p.nombre || p.email || 'Sin nombre'); return; }
      var g = r.planes[p.plan] = r.planes[p.plan] || { plan: p.plan, botellas: b, socios: 0, cajas: 0 };
      g.socios++; g.cajas += CAJA[b]; r.socios++; r.botellas += b; r.total += CAJA[b];
    });
    r.planes = Object.keys(r.planes).map(function (k) { return r.planes[k]; }).sort(function (x, y) { return x.botellas - y.botellas || y.socios - x.socios; });
    return r;
  }
  // Despachos del club por empresa (columna Despacho de la planilla). Tarifas que dio el dueño (11-12-2026):
  // Arturo Pérez $1.000 si la dirección dice «emporio» y $4.000 el resto. Endelivery es solo del club: su factura
  // del mes completa, repartida entre sus envíos (facturaEndelivery = null si no hay factura). Las demás, sin tarifa.
  function despachosClub(planilla, facturaEndelivery) {
    var r = { empresas: {}, envios: 0, total: 0, sinTarifa: 0, armado: 0, armadoN: 0, porSocio: [] };
    (planilla || []).forEach(function (p) {
      if (['pausa', 'baja'].indexOf(p.estado || '') >= 0) return;
      var nombre = String(p.despacho || '').trim() || 'Sin despacho anotado', k = nombre.toLowerCase(), costo = null, tramo = nombre;
      // armado de la caja que cobra Sur Llaima ($500) a las que despacha otra empresa (planillas de Daniel Zepeda, 12-12)
      if (Number(p.costo_armado) > 0) { r.armado += Number(p.costo_armado); r.armadoN++; r.total += Number(p.costo_armado); }
      if (p.costo_despacho != null && /sur\s*llaima/.test(k) && !/blue/i.test(p.despacho_detalle || '')) {   // tarifa de Sur Llaima de ese socio, de su planilla
        costo = Number(p.costo_despacho); tramo = (/lalog/i.test(p.despacho_detalle || '') ? 'Lalogística (Eduardo)' : 'Sur Llaima') + ' · según planilla';
      } else if (p.costo_despacho != null) {   // costo real del envío de ese socio (detalle de la factura de Blue Express, con IVA)
        costo = Number(p.costo_despacho); tramo = 'Blue Express · según detalle';
        r.detalle = r.detalle || []; r.detalle.push({ nombre: p.nombre, comuna: p.comuna, costo: costo, anotado: nombre });
      } else if (/^arturo/.test(k)) { var emp = /empor/i.test(p.direccion || ''); costo = emp ? 1000 : 4000; tramo = 'Arturo Pérez · ' + (emp ? 'Emporio' : 'a domicilio'); }
      var g = r.empresas[tramo] = r.empresas[tramo] || { empresa: tramo, envios: 0, tarifa: costo, costo: 0 };
      g.envios++; r.envios++;
      var fila = { socio: p, envio: costo, armado: Number(p.costo_armado) || 0, grupo: g }; r.porSocio.push(fila);
      if (costo != null && p.costo_despacho != null) g.tarifa = null;   // cada envío con su costo: no hay tarifa única
      if (p.costo_despacho == null && /^endelivery/.test(k)) { g.factura = true; return; }
      if (costo == null) r.sinTarifa++; else { g.costo += costo; r.total += costo; }
    });
    Object.keys(r.empresas).forEach(function (k) {
      var g = r.empresas[k]; if (!g.factura) return;
      if (facturaEndelivery == null) { r.sinTarifa += g.envios; return; }
      g.costo = facturaEndelivery; g.tarifa = Math.round(facturaEndelivery / g.envios); r.total += facturaEndelivery;
    });
    r.porSocio.forEach(function (f) { if (f.envio == null && f.grupo.factura && facturaEndelivery != null) f.envio = f.grupo.tarifa; delete f.grupo; });
    r.empresas = Object.keys(r.empresas).map(function (k) { return r.empresas[k]; }).sort(function (x, y) { return y.envios - x.envios; });
    return r;
  }
  function pagaSocio(p) { return Number(p.importe) > 0 && ['impago', 'pausa', 'baja'].indexOf(p.estado || '') < 0; }
  function siguienteMes(mes) { var a = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7)) + 1; if (m > 12) { m = 1; a++; } return a + '-' + (m < 10 ? '0' : '') + m; }
  // Socios de un mes con la forma de los contactos del CRM, para reutilizar resumenClub.
  function sociosDePlanilla(planilla) {
    return (planilla || []).map(function (p) {
      var modo = String(p.modo_pago || '').trim();
      return { nombre: p.nombre, email: p.email, comuna: p.comuna, club_estado: pagaSocio(p) ? 'al_dia' : null,
        club_plan: p.plan, club_monto: p.importe, club_canal: modo ? modo.toUpperCase() : 'Sin medio anotado' };
    });
  }
  // El club en el flujo y en las ventas: por cada mes de la planilla, la suma de lo que pagan sus socios.
  function clubMovs(socios) {
    var porMes = {};
    (socios || []).forEach(function (p) { if (pagaSocio(p)) porMes[p.mes] = (porMes[p.mes] || 0) + Number(p.importe); });
    return Object.keys(porMes).sort().map(function (m) {
      return { id: 'c' + m, tipo: 'ingreso', categoria: 'Club', origen: 'club', fecha: m + '-01', pagado_en: m + '-01', monto: porMes[m] };
    });
  }
  // La lista del mes que viene parte de la de este mes: siguen todos menos los que se dieron de baja,
  // con el estado y la nota en blanco (son del mes).
  function copiaMes(planilla, mes) {
    return (planilla || []).filter(function (p) { return p.estado !== 'baja' && p.estado !== 'renuncia'; }).map(function (p) {
      return { mes: mes, nombre: p.nombre, email: p.email || null, celular: p.celular || null, rut: p.rut || null, comuna: p.comuna || null,
        plan: p.plan || null, importe: Number(p.importe) || 0, modo_pago: p.modo_pago || null, despacho: p.despacho || null, cobro_junto: p.cobro_junto || null };
    });
  }
  // Cada socio de la planilla contra su suscripción en Reveniu o Mercado Pago:
  //   ok = al día y mismo monto · monto = al día con otro monto · alerta = la pasarela no lo tiene al día
  //   falta = no aparece · manual = PAT o transferencia (no hay con qué cruzar) · sinpago
  // `sobrantes`: suscripciones al día en la pasarela que ningún socio de la planilla explica.
  function validarClub(planilla, membresias) {
    var M = membresias || [], idx = {}, idxP = {}, usadas = {}, cuenta = { ok: 0, monto: 0, alerta: 0, falta: 0, manual: 0, sinpago: 0 };
    M.forEach(function (m, i) { clavesPersona(m.contacto || {}).forEach(function (k) { (idx[k] = idx[k] || []).push(i); }); });
    // Pago conjunto: los socios con el mismo `cobro_junto` pagan con UNA suscripción (p. ej. el hijo
    // paga la suya y la de su padre). Se cruzan como uno solo: suma de importes contra ese cobro.
    var grupos = {}, hecho = {};
    (planilla || []).forEach(function (p) { if (p.cobro_junto) (grupos[p.cobro_junto] = grupos[p.cobro_junto] || []).push(p); });
    var cruzar = function (personas, canal, imp) {
      var donde = canal === 'reveniu' ? 'Reveniu' : 'Mercado Pago', cand = {}, v;
      personas.forEach(function (q) { clavesPersona(q).forEach(function (k) { (idx[k] || []).forEach(function (i) { if (M[i].canal === canal && !usadas[i]) cand[i] = 1; }); }); });
      M.forEach(function (m, i) { if (m.canal === canal && !usadas[i] && personas.some(function (q) { return mismoNombre(q.nombre, (m.contacto || {}).nombre); })) cand[i] = 1; });
      var ids = Object.keys(cand).map(Number).sort(function (a, b) {   // primero la que está al día; después, el pago más reciente
        return (M[b].estado === 'al_dia') - (M[a].estado === 'al_dia') || String(M[b].ultimo_pago || '').localeCompare(String(M[a].ultimo_pago || ''));
      });
      var m = M[ids[0]];
      if (!m) return { v: 'falta', nota_cruce: 'No aparece en ' + donde };
      usadas[ids[0]] = 1;
      // Plan anual (regla del dueño): el importe del mes es el cobro anual ÷ 12. Se reconoce porque
      // la pasarela cobra 8 o más veces el importe; calza si la doceava parte es el importe (± $1).
      var cobro = Number(m.monto) || 0, anual = cobro >= imp * 8, alMes = anual ? Math.round(cobro / 12) : Math.round(cobro);
      v = m.estado !== 'al_dia' ? { v: 'alerta', nota_cruce: 'En ' + donde + ' figura ' + String(ESTADO_CLUB[m.estado] || m.estado).toLowerCase() }
        : Math.abs(alMes - Math.round(imp)) > (anual ? 1 : 0) ? { v: 'monto', nota_cruce: 'Al día, pero en ' + donde + ' paga ' + plata(cobro) + (anual ? ' al año (' + plata(alMes) + ' al mes)' : '') }
        : { v: 'ok', nota_cruce: 'Al día en ' + donde + (anual ? ' · plan anual de ' + plata(cobro) : '') };
      v.monto_pasarela = cobro; v.ultimo_pago = m.ultimo_pago || null;
      return v;
    };
    var filas = (planilla || []).map(function (p) {
      var modo = String(p.modo_pago || '').trim().toUpperCase(), canal = MODO_CANAL[modo], g = p.cobro_junto && grupos[p.cobro_junto].length > 1 ? grupos[p.cobro_junto] : null, v;
      clavesPersona(p).forEach(function (k) { idxP[k] = modo || 'sin medio de pago'; });
      if (!(Number(p.importe) > 0)) v = { v: 'sinpago', nota_cruce: 'Sin pago' };
      else if (!canal) v = { v: 'manual', nota_cruce: modo ? 'Sin cruce automático (' + modo + ')' : 'Sin medio de pago anotado' };
      else if (g) {
        if (!hecho[p.cobro_junto]) {
          var suma = 0;
          g.forEach(function (q) { suma += Number(q.importe) || 0; });
          hecho[p.cobro_junto] = cruzar(g, canal, suma);
          hecho[p.cobro_junto].nota_cruce += ' · un solo cobro por ' + g.length + ' socios (' + plata(suma) + ')';
        }
        v = Object.assign({}, hecho[p.cobro_junto]);
      } else v = cruzar([p], canal, Number(p.importe));
      cuenta[v.v]++;
      return Object.assign({}, p, v);
    });
    var sobrantes = M.filter(function (m, i) { return m.estado === 'al_dia' && !usadas[i] && (m.canal === 'reveniu' || m.canal === 'mercadopago'); }).map(function (m) {
      var enPlanilla = clavesPersona(m.contacto || {}).map(function (k) { return idxP[k]; }).filter(Boolean)[0];
      return Object.assign({}, m, { nota: enPlanilla ? 'En la planilla figura con ' + enPlanilla : 'No está en la planilla' });
    });
    return { filas: filas, cuenta: cuenta, sobrantes: sobrantes };
  }

  // Cobros que son del club: todo Reveniu; de Mercado Pago, los recurrentes o los que dicen club/suscripción
  function esCobroClub(c) { return c.canal === 'reveniu' || c.canal === 'pat' || /recurring_payment|club up to wine|suscrip/i.test(c.detalle || ''); }
  var DONDE = { reveniu: 'Reveniu', mercadopago: 'Mercado Pago', pat: 'Transdata' };
  // Cruce de un mes YA cerrado contra los cobros reales de ese mes (adm_cobros):
  //   ok = se cobró el importe · monto = se cobró otro monto (`cobrado`) · alerta = tiene suscripción y no hubo cobro ese mes
  //   falta = no aparece en la pasarela · manual y sinpago como en validarClub
  // Plan anual: un cobro de 8 o más veces el importe, ese mes o en los 11 anteriores; vale la doceava parte.
  function validarMes(planilla, membresias, cobros, mes) {
    // PAT = Transdata: sus cobros vienen de la cartola (por RUT, sin nombre). Cada RUT con cobros hace de
    // «suscripción»; se cruza solo hasta el último mes con cartola cargada (`hastaPat`).
    var ruts = {}, hastaPat = '';
    (cobros || []).forEach(function (c) { if (c.canal === 'pat') { ruts[c.suscripcion] = 1; if (String(c.fecha).slice(0, 7) > hastaPat) hastaPat = String(c.fecha).slice(0, 7); } });
    var M = (membresias || []).concat(Object.keys(ruts).map(function (r) { return { canal: 'pat', id_externo: r, contacto: { rut: r, nombre: 'RUT ' + r } }; }));
    var idx = {}, idxP = {}, porSub = {}, usados = {}, nombreSub = {}, grupos = {}, hecho = {};
    var cuenta = { ok: 0, monto: 0, alerta: 0, falta: 0, manual: 0, sinpago: 0 }, desdeAnual = mesesHasta(mes, 12)[0];
    M.forEach(function (m, i) {
      nombreSub[m.canal + ':' + m.id_externo] = m.contacto || {};
      clavesPersona(m.contacto || {}).forEach(function (k) { (idx[k] = idx[k] || []).push(i); });
    });
    (cobros || []).forEach(function (c, i) {
      if (!esCobroClub(c)) return;
      var k = c.canal + ':' + c.suscripcion; (porSub[k] = porSub[k] || []).push({ i: i, fecha: String(c.fecha), monto: Number(c.monto) || 0 });
    });
    (planilla || []).forEach(function (p) { if (p.cobro_junto) (grupos[p.cobro_junto] = grupos[p.cobro_junto] || []).push(p); });
    var reciente = function (a, b) { return a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0; };
    var cruzar = function (personas, canal, imp) {
      var donde = DONDE[canal], subs = {}, todos = [];
      personas.forEach(function (q) { clavesPersona(q).forEach(function (k) { (idx[k] || []).forEach(function (i) { if (M[i].canal === canal) subs[canal + ':' + M[i].id_externo] = 1; }); }); });
      M.forEach(function (m) { if (m.canal === canal && personas.some(function (q) { return mismoNombre(q.nombre, (m.contacto || {}).nombre); })) subs[canal + ':' + m.id_externo] = 1; });
      if (!Object.keys(subs).length) return { v: 'falta', nota_cruce: 'No aparece en ' + donde + (canal === 'pat' ? ' (se busca por RUT)' : '') };
      Object.keys(subs).forEach(function (k) { todos = todos.concat(porSub[k] || []); });
      var delMes = todos.filter(function (c) { return c.fecha.slice(0, 7) === mes && !usados[c.i]; }).sort(reciente);
      var anualPrevio = todos.filter(function (c) { var m = c.fecha.slice(0, 7); return m >= desdeAnual && m < mes && c.monto >= imp * 8; }).sort(reciente)[0];
      var c = delMes[0] || anualPrevio;
      if (!c) {
        var ult = todos.filter(function (x) { return x.fecha.slice(0, 7) < mes; }).sort(reciente)[0];
        return { v: 'alerta', nota_cruce: 'Sin cobro en ' + donde + ' este mes' + (ult ? ' · último: ' + fechaCorta(ult.fecha) : ' · nunca cobró'), sin_cobro: true, donde: donde };
      }
      delMes.forEach(function (x) { usados[x.i] = 1; });
      var anual = c.monto >= imp * 8, alMes = anual ? Math.round(c.monto / 12) : Math.round(c.monto), igual = Math.abs(alMes - Math.round(imp)) <= (anual ? 1 : 0);
      return { v: igual ? 'ok' : 'monto', cobrado: alMes, ultimo_pago: c.fecha.slice(0, 10),
        nota_cruce: (anual ? 'Plan anual de ' + plata(c.monto) + ' (' + plata(alMes) + ' al mes)' : donde + ' cobró ' + plata(c.monto)) + (delMes.length > 1 ? ' · ' + delMes.length + ' cobros en el mes' : '') };
    };
    var filas = (planilla || []).map(function (p) {
      var modo = String(p.modo_pago || '').trim().toUpperCase(), canal = MODO_CANAL[modo] || (modo === 'PAT' && hastaPat && mes <= hastaPat ? 'pat' : null), g = p.cobro_junto && grupos[p.cobro_junto].length > 1 ? grupos[p.cobro_junto] : null, v;
      clavesPersona(p).forEach(function (k) { idxP[k] = 1; });
      if (!(Number(p.importe) > 0)) v = { v: 'sinpago', nota_cruce: 'Sin pago' };
      else if (!canal) v = { v: 'manual', nota_cruce: modo === 'PAT' ? 'Falta la cartola de Transdata de este mes' : modo ? 'Sin cruce automático (' + modo + ')' : 'Sin medio de pago anotado' };
      else if (g) {
        if (!hecho[p.cobro_junto]) {
          var suma = 0;
          g.forEach(function (q) { suma += Number(q.importe) || 0; });
          hecho[p.cobro_junto] = cruzar(g, canal, suma);
          hecho[p.cobro_junto].nota_cruce += ' · un solo cobro por ' + g.length + ' socios (' + plata(suma) + ')';
          hecho[p.cobro_junto].junto = true;
        }
        v = Object.assign({}, hecho[p.cobro_junto]);
      } else v = cruzar([p], canal, Number(p.importe));
      cuenta[v.v]++;
      return Object.assign({}, p, v);
    });
    // cobros del club de ese mes que ningún socio de la lista explica
    var sobrantes = [];
    Object.keys(porSub).forEach(function (k) {
      porSub[k].forEach(function (c) {
        if (c.fecha.slice(0, 7) !== mes || usados[c.i]) return;
        var canal = k.split(':')[0], quien = nombreSub[k] || {};
        sobrantes.push({ canal: canal, contacto: { nombre: quien.nombre || quien.email || k.slice(canal.length + 1) }, plan: '', monto: c.monto, ultimo_pago: c.fecha.slice(0, 10),
          nota: clavesPersona(quien).some(function (x) { return idxP[x]; }) || (planilla || []).some(function (q) { return mismoNombre(q.nombre, quien.nombre); }) ? 'Está en la lista con otro medio de pago o es un segundo cobro' : 'No está en la lista de este mes' });
      });
    });
    return { filas: filas, cuenta: cuenta, sobrantes: sobrantes };
  }
  // Lo que «Ajustar a lo cobrado» cambia en un mes cerrado: el importe pasa a lo que cobró la pasarela y
  // quien tiene suscripción pero no tuvo cobro queda impago (solo si nadie le puso estado a mano).
  // Los pagos conjuntos no se tocan: su reparto es decisión del dueño.
  function ajustesDelMes(filas, donde) {
    var out = [];
    (filas || []).forEach(function (p) {
      var nota = function (t) { return (p.nota ? p.nota + ' · ' : '') + t; };
      if (p.junto) return;
      if (p.v === 'monto' && p.cobrado > 0) out.push({ id: p.id, tipo: 'importe', cambio: { importe: p.cobrado, nota: nota('Importe ajustado a lo cobrado (antes ' + plata(p.importe) + ')') } });
      else if (p.v === 'alerta' && p.sin_cobro && !p.estado) out.push({ id: p.id, tipo: 'impago', cambio: { estado: 'impago', nota: nota('Sin cobro en ' + (p.donde || 'la pasarela') + ' este mes') } });
    });
    return out;
  }

  // --- Vendedores (27-12): cada venta queda a nombre de quien la trajo (adm_ventas_vendedor) y la comisión se gana
  // solo con pagos confirmados. Las reglas (montos y tramos) vienen de la base: este archivo es público.
  function sinTilde(x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim(); }
  function comisionPlan(reglas, plan, tipo) {
    var k = Object.keys((reglas || {}).planes || {}).filter(function (p) { return sinTilde(p) === sinTilde(plan); })[0];
    return k ? reglas.planes[k][tipo === 'anual' ? 1 : 0] : null;
  }
  function comisionVino(reglas, monto, descuento) {   // sobre el neto: precio ÷ 1,395 (IVA + ILA)
    var t = ((reglas || {}).vino || []).filter(function (x) { return descuento <= x[0]; })[0];
    return t ? Math.round(monto / 1.395 * t[1]) : 0;
  }
  function bonoTramo(tramos, n) { return (tramos || []).reduce(function (b, t) { return n >= t[0] ? t[1] : b; }, 0); }
  function mismaPersona(a, b) {   // por correo, celular o RUT; el nombre solo decide si a uno le faltan los tres
    var A = clavesPersona(a), B = clavesPersona(b);
    return A.some(function (k) { return B.indexOf(k) >= 0; }) || ((!A.length || !B.length) && mismoNombre(a.nombre, b.nombre));
  }
  // Los socios de cada mes con `confirmado`: la pasarela cobró ese mes (o hay un anual vigente), o alguien lo marcó «Al día».
  // «Sin revisar» y «Nuevo» no bastan: la lista del mes nace como copia de la anterior.
  function pagosDelClub(club, membresias, cobros, mesHoy, desde) {
    var meses = {}, out = [];
    (club || []).forEach(function (p) { if (p.mes >= desde && p.mes <= mesHoy) (meses[p.mes] = meses[p.mes] || []).push(p); });
    Object.keys(meses).sort().forEach(function (mes) {
      var val = mes < mesHoy ? validarMes(meses[mes], membresias, cobros, mes) : validarClub(meses[mes], membresias);
      val.filas.forEach(function (p) {
        var cobro = (p.v === 'ok' || p.v === 'monto') && (mes < mesHoy || String(p.ultimo_pago || '').slice(0, 7) === mes || p.monto_pasarela >= Number(p.importe) * 8);
        out.push(Object.assign({}, p, { confirmado: pagaSocio(p) && (cobro || p.estado === 'al_dia') }));
      });
    });
    return out;
  }
  // La cuenta de un vendedor: qué ganó con cada cliente y en qué mes, los bonos, lo pagado y el saldo.
  // Mensual: mitad con el 1er pago del socio y mitad con el 3ro. Anual: todo con el pago. Vino: el día de la venta.
  function cuentaVendedor(vendedor, ventas, pagos, reglas, movs) {
    var r = { vendedor: vendedor, filas: [], meses: {}, ganado: 0, pagado: 0, saldo: 0 }, nuevos = [], vinos = {};
    var sumar = function (mes, monto, texto) { if (!monto) return; (r.meses[mes] = r.meses[mes] || { total: 0, lineas: [] }).total += monto; r.meses[mes].lineas.push({ texto: texto, monto: monto }); r.ganado += monto; };
    (ventas || []).filter(function (v) { return sinTilde(v.vendedor) === sinTilde(vendedor); }).sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id; }).forEach(function (v) {
      var x = Object.assign({}, v, { pagos: 0, ganado: 0, estado: '' }), total = Number(v.comision) || 0;
      r.filas.push(x);
      if (v.anulada) { x.estado = 'Anulada'; return; }
      if (v.tipo === 'vino') {
        var mv = v.fecha.slice(0, 7);
        vinos[mv] = (vinos[mv] || 0) + Number(v.monto); x.ganado = total; x.estado = 'Pagada por el cliente';
        return sumar(mv, total, v.cliente + ' · vinos');
      }
      var persona = { nombre: v.cliente, email: v.email, celular: v.celular, rut: v.rut }, suyos = pagos.filter(function (p) { return p.mes >= v.fecha.slice(0, 7) && mismaPersona(persona, p); });
      var porMes = {}; suyos.forEach(function (p) { if (p.confirmado && !porMes[p.mes]) porMes[p.mes] = p; });
      var ok = Object.keys(porMes).sort(); x.pagos = ok.length;
      var cumple = v.tipo === 'anual' ? ok[0] : ok[2];   // el bono cuenta al socio con su 3er pago (o con el año pagado)
      var planCuenta = v.tipo !== 'anual' && ok[2] && comisionPlan(reglas, porMes[ok[2]].plan, 'mensual') != null ? porMes[ok[2]].plan : v.plan;
      x.suma = !((reglas || {}).bono_socios_sin || []).some(function (p) { return sinTilde(p) === sinTilde(planCuenta); });   // Gran Reserva y Premium no suman para la meta
      if (cumple && x.suma) nuevos.push(cumple);
      if (v.tipo === 'anual') {
        if (ok[0]) { x.ganado = total; sumar(ok[0], total, v.cliente + ' · ' + v.plan + ' anual'); }
      } else {
        var c1 = Math.round(total / 2), c2 = total - c1, plan3 = ok[2] && porMes[ok[2]].plan;
        if (plan3 && sinTilde(plan3) !== sinTilde(v.plan)) { var otro = comisionPlan(reglas, plan3, 'mensual'); if (otro != null) c2 = Math.round(otro / 2); }   // cambió de plan
        if (ok[0]) { x.ganado += c1; sumar(ok[0], c1, v.cliente + ' · ' + v.plan + ', 1er pago'); }
        if (ok[2]) { x.ganado += c2; sumar(ok[2], c2, v.cliente + ' · ' + (plan3 || v.plan) + ', 3er pago'); }
      }
      x.estado = !suyos.length ? 'No está en la lista del Club' : !ok.length ? 'Pago por confirmar' : v.tipo === 'anual' ? 'Año pagado' : ok.length + (ok.length === 1 ? ' pago' : ' pagos');
      x.falta = !ok.length;
    });
    // Metas acumuladas: los socios se suman en el tiempo (no parten de cero cada mes) y cada meta se gana una vez, por la diferencia
    // ponytail: los cobros se leen de los últimos 25 meses; si un vendedor pasa de 2 años, guardar las metas ya ganadas
    var metas = (reglas || {}).bono_socios || [];
    r.socios = nuevos.length; r.meta = metas.filter(function (t) { return t[0] > r.socios; })[0];
    nuevos.sort().forEach(function (mes, i) { sumar(mes, bonoTramo(metas, i + 1) - bonoTramo(metas, i), 'Bono por llegar a ' + (i + 1) + ' socios'); });
    Object.keys(vinos).forEach(function (m) { sumar(m, bonoTramo((reglas || {}).bono_vinos, vinos[m]), 'Bono por ' + plata(vinos[m]) + ' en vinos'); });
    (movs || []).forEach(function (m) { if (/^comision-/.test(m.id_externo || '') && sinTilde(m.contraparte) === sinTilde(vendedor)) r.pagado += Number(m.monto) || 0; });
    r.saldo = r.ganado - r.pagado;
    return r;
  }
  // Una inscripción que llegó con código, como venta por anotar. detalle: «Plan Duo mensual · $25.990/mes · Ñuñoa»
  function ventaDeReferido(x, vendedores, planes) {
    var quien = (vendedores || []).filter(function (y) { return y.codigo === x.codigo; })[0];
    if (x.pedido) return { vendedor: quien ? quien.nombre : x.codigo, tipo: 'vino', cliente: x.nombre, email: x.email, celular: x.celular, rut: x.rut, monto: Number(x.monto), descuento: Number(x.descuento) || 0,
      detalle: 'Pedido web ' + x.pedido, fecha: new Date(x.creado).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }) };
    var m = /^Plan (.+?)( ANUAL| mensual)? · /.exec(x.detalle || '');
    return { vendedor: quien ? quien.nombre : x.codigo, tipo: m && m[2] === ' ANUAL' ? 'anual' : 'mensual', cliente: x.nombre, email: x.email, celular: x.celular, rut: x.rut,
      plan: (m && planes.filter(function (p) { return sinTilde(p) === sinTilde(m[1]); })[0]) || '',
      fecha: new Date(x.creado).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }) };
  }
  function referidosPendientes(referidos, ventas) {
    return (referidos || []).filter(function (x) { return !(ventas || []).some(function (v) { return x.pedido ? v.detalle === 'Pedido web ' + x.pedido : !v.anulada && v.tipo !== 'vino' && mismaPersona(x, { nombre: v.cliente, email: v.email, celular: v.celular, rut: v.rut }); }); });
  }
  // Por qué una suscripción no se puede anotar (o null): ya tiene vendedor, o estuvo en el Club en los 6 meses anteriores
  function reparoVenta(v, ventas, club) {
    if (v.tipo === 'vino') {
      var rep = /^Pedido web \d+$/.test(v.detalle || '') && (ventas || []).filter(function (x) { return !x.anulada && x.detalle === v.detalle; })[0];
      return rep ? 'El ' + v.detalle.toLowerCase() + ' ya está anotado a nombre de ' + rep.vendedor + '.' : null;
    }
    var persona = { nombre: v.cliente, email: v.email, celular: v.celular, rut: v.rut }, mes = v.fecha.slice(0, 7), desde = mesesHasta(mes, 7)[0];
    var ya = (ventas || []).filter(function (x) { return !x.anulada && x.tipo !== 'vino' && mismaPersona(persona, { nombre: x.cliente, email: x.email, celular: x.celular, rut: x.rut }); })[0];
    if (ya) return 'Ese cliente ya está anotado a nombre de ' + ya.vendedor + ' (' + fechaCorta(ya.fecha) + ').';
    var antes = (club || []).filter(function (p) { return p.mes >= desde && p.mes < mes && pagaSocio(p) && mismaPersona(persona, p); }).map(function (p) { return p.mes; }).sort().pop();
    return antes ? 'No es socio nuevo: estuvo en el Club en ' + antes.slice(5) + '-' + antes.slice(0, 4) + '.' : null;
  }

  // ==/ADM==
  if (typeof module !== 'undefined' && module.exports) {   // solo para los tests
    module.exports = { fonoWhatsApp: fonoWhatsApp, esc: esc, personalizar: personalizar,
      mesesHasta: mesesHasta, resultadoSocios: resultadoSocios, cuentaVendedor: cuentaVendedor, pagosDelClub: pagosDelClub, comisionVino: comisionVino, comisionPlan: comisionPlan, reparoVenta: reparoVenta, ventaDeReferido: ventaDeReferido, referidosPendientes: referidosPendientes, preciosPorVino: preciosPorVino, stockValorizado: stockValorizado, stockCopia: stockCopia, balanceMensual: balanceMensual, grupoGasto: grupoGasto, deudaDueno: deudaDueno, flujoCajaTest: flujoCaja, flujoCaja: flujoCaja, gastosPorMes: gastosPorMes, costoVino: costoVino, cajasClub: cajasClub, planesDelMes: planesDelMes, despachosClub: despachosClub, ventasPorMes: ventasPorMes, emporioMovs: emporioMovs, sociosDePlanilla: sociosDePlanilla, validarClub: validarClub, pagaSocio: pagaSocio, siguienteMes: siguienteMes, validarMes: validarMes, ajustesDelMes: ajustesDelMes, mismoNombre: mismoNombre, esCobroClub: esCobroClub, clubMovs: clubMovs, copiaMes: copiaMes, pendientesAdm: pendientesAdm, resumenClub: resumenClub,
      plata: plata, cuerpoHtml: cuerpoHtml, correoHtml: correoHtml, correoTexto: correoTexto, correoDe: correoDe, evaluarCampana: evaluarCampana, cotizacionTexto: cotizacionTexto, mezclarChat: mezclarChat, fonoBonito: fonoBonito, ofertaTexto: ofertaTexto, netoUnitario: netoUnitario, totalesNetos: totalesNetos, fusionarPrecios: fusionarPrecios, lineasDeCotizacion: lineasDeCotizacion,
      enlaceSeguro: enlaceSeguro, csvLeer: csvLeer, csvMapear: csvMapear, csvSalida: csvSalida,
      diasDesde: diasDesde, estadoPorFecha: estadoPorFecha, rutNormalizar: rutNormalizar,
      paykuFila: paykuFila, patAgrupar: patAgrupar, textoWhatsApp: textoWhatsApp, alcanzables: alcanzables, arregloPg: arregloPg };
    return;
  }

  // ==========================================================================
  // 2) Estado
  // ==========================================================================

  var sb = null;
  var VACIA = { id: null, nombre: '', canal: 'correo', asunto: '', cuerpo: '', html: null, segmento_id: null, destinatarios: [], estado: 'borrador' };
  var S = {
    sesion: null, admin: false, dueno: false, listo: false,
    vista: 'resumen',
    contactos: [], total: 0, q: '', origen: '', etiqueta: '', excluir: '', compras: '', club: '', estado: '', sel: {}, ficha: null,
    eventos: [],
    segmentos: [], plantillas: [], campanas: [], historial: [], cola: null, metricas: null,
    etiquetas: [],
    campana: null, adjuntos: [], previa: 'escritorio',
    picker: null,   // panel de destinatarios: { todos: [], q: '' }
    nombres: {},    // id -> nombre, para mostrar los destinatarios elegidos
    plantillaEdit: null,   // copia de la plantilla abierta en la vista Plantillas
    recuperar: false,      // true mientras se elige una clave nueva (enlace de recuperacion)
    resultados: null,      // campana cuyo panel de resultados esta abierto
    cotizaciones: [], verCotizaciones: false,   // historial del cotizador y si la lista esta desplegada
    listaPrecios: [], catalogo: [], netos: { q: '', desc: 0, lineas: [] },   // calculador de netos para factura
    adm: { tab: 'resumen', listo: false, movs: [], socios: [], eventos: [], emporio: [], club: [], clubMes: '', clubVer: 'todos', socioNuevo: null, membresias: [], cobros: [], f: { tipo: 'egreso' }, v: {} },   // administración (solo dueños)
    cotizacionDeCampana: null,                  // cotizacion que origino la campana abierta (para enlazarla al guardar)
    programar: null,       // 'YYYY-MM-DDTHH:MM' mientras se elige fecha y hora de envio
    wa: { chats: [], jid: null, msgs: [], soloPend: false, borrador: '', enviando: false, abajo: false },   // bandeja de WhatsApp
    importar: null,
    msj: '', err: false, ocupado: false, confirmar: false, progreso: '',
  };

  // Diseños de arranque, como la galería de plantillas de Brevo/Mailchimp.
  var GALERIA = [
    { nombre: 'Novedades del mes', asunto: 'Lo nuevo en Up to Wine, {nombre}',
      cuerpo: '## Hola {nombre}\n\nEste mes sumamos vinos que nos tienen entusiasmados. Te dejamos tres que vale la pena probar.\n\n- **Vino uno** — una línea de por qué\n- **Vino dos** — una línea de por qué\n- **Vino tres** — una línea de por qué\n\n[[Ver el catálogo|https://uptowine.cl]]\n\nSalud,\nEquipo Up to Wine' },
    { nombre: 'Oferta con fecha', asunto: 'Solo hasta el domingo: {nombre}, esto te interesa',
      cuerpo: '## Tres días, seis botellas\n\nHola {nombre}, armamos una caja especial a precio de socio y la dejamos disponible hasta el domingo.\n\n**Qué trae**\n\n- Dos tintos de guarda\n- Dos de entrada, para la semana\n- Dos blancos frescos\n\n[[Quiero la caja|https://uptowine.cl]]\n\nSi te quedan dudas, respóndenos este correo y te ayudamos a elegir.' },
    { nombre: 'Bienvenida', asunto: 'Bienvenido al club, {nombre}',
      cuerpo: '## Qué bueno tenerte, {nombre}\n\nDesde hoy eres parte del club. Esto es lo que ganas:\n\n- Precios de socio en todo el catálogo\n- La revista mensual con las fichas de cada vino\n- Acceso a las botellas que llegan en poca cantidad\n\n[[Entrar a mi cuenta|https://app.uptowine.cl]]\n\nCualquier cosa, escríbenos por aquí mismo.' },
    { nombre: 'Recuperar cliente', asunto: '{nombre}, hace rato que no nos vemos',
      cuerpo: '## Te echamos de menos\n\nHola {nombre}: revisando nuestras notas vimos que hace un tiempo no pides nada. Nos gustaría saber si fue algo nuestro.\n\nSi quieres retomar, responde este correo con lo que sueles tomar y te armamos una selección a tu medida.\n\n[[Ver lo nuevo|https://uptowine.cl]]' },
  ];

  var CSS = [
    '.utwi{--bg:#f6f7f9;--panel:#fff;--linea:#e6e8ec;--tx:#111827;--tx2:#6b7280;--tx3:#9aa1ad;--crim:#E2123F;--crimSoft:#fdeef1;--ok:#0b7a4b;--okSoft:#e8f6ef;--warn:#9a5b00;--warnSoft:#fdf3e3;',
    '  width:min(1320px,calc(100% - 16px));margin:22px auto;color:var(--tx);font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;background:var(--bg);border:1px solid var(--linea);border-radius:16px;overflow:hidden}',
    '.utwi *{box-sizing:border-box}',
    '.utwi h1,.utwi h2,.utwi h3{margin:0;color:var(--tx)!important;font-family:inherit;letter-spacing:-.2px}',
    '.utwi h1{font-size:19px;font-weight:650}',
    '.utwi h3{font-size:15px;font-weight:620}',
    '.utwi a{color:var(--crim)}',
    /* cabecera */
    '.utwi .top{display:flex;align-items:center;gap:12px;padding:13px 16px;background:var(--panel);border-bottom:1px solid var(--linea)}',
    '.utwi .marca{display:flex;align-items:center;gap:9px;font-weight:700;letter-spacing:-.3px}',
    '.utwi .punto{width:9px;height:9px;border-radius:50%;background:var(--crim)}',
    '.utwi .top .sp{margin-left:auto;display:flex;align-items:center;gap:10px;color:var(--tx2);font-size:12.5px}',
    /* estructura */
    '.utwi .cuerpo{display:grid;grid-template-columns:196px 1fr;min-height:560px}',
    '.utwi .lado{padding:12px 10px;background:var(--panel);border-right:1px solid var(--linea)}',
    '.utwi .nav{display:flex;align-items:center;gap:9px;width:100%;padding:9px 11px;margin-bottom:2px;border:0;border-radius:9px;background:transparent;color:var(--tx2);cursor:pointer;font:inherit;font-size:13.5px;text-align:left}',
    '.utwi .nav:hover{background:#f2f4f7;color:var(--tx)}',
    '.utwi .nav.on{background:var(--crimSoft);color:var(--crim);font-weight:600}',
    '.utwi .nav .n{margin-left:auto;font-size:11.5px;color:var(--tx3)}',
    '.utwi .panel{padding:18px;overflow:auto}',
    '.utwi .cab{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px}',
    '.utwi .cab .sp{margin-left:auto;display:flex;gap:8px;flex-wrap:wrap}',
    /* tarjetas */
    '.utwi .card{padding:15px;background:var(--panel);border:1px solid var(--linea);border-radius:13px}',
    '.utwi .grid{display:grid;gap:12px}',
    '.utwi .g4{grid-template-columns:repeat(4,1fr)}',
    '.utwi .g3{grid-template-columns:repeat(3,1fr)}',
    '.utwi .g2{grid-template-columns:1fr 1fr}',
    '.utwi .kpi b{display:block;font-size:26px;font-weight:680;letter-spacing:-.5px}',
    '.utwi .kpi span{color:var(--tx2);font-size:12.5px}',
    /* controles */
    '.utwi input,.utwi textarea,.utwi select{width:100%;padding:9px 11px;border:1px solid var(--linea);border-radius:9px;background:#fff;color:var(--tx);font:inherit}',
    '.utwi input:focus,.utwi textarea:focus,.utwi select:focus{outline:2px solid var(--crimSoft);border-color:var(--crim)}',
    '.utwi textarea{min-height:260px;resize:vertical;font-size:13.5px;line-height:1.6}',
    '.utwi .lbl{display:block;margin:12px 0 5px;color:var(--tx2);font-size:12px;font-weight:600}',
    '.utwi .btn{display:inline-flex;align-items:center;gap:7px;padding:9px 15px;border:1px solid var(--crim);border-radius:9px;background:var(--crim);color:#fff;cursor:pointer;font:inherit;font-size:13px;font-weight:600;white-space:nowrap}',
    '.utwi .btn:hover{filter:brightness(1.05)}',
    '.utwi .btn[disabled]{opacity:.45;cursor:not-allowed}',
    '.utwi .btn.sec{background:#fff;color:var(--tx);border-color:var(--linea)}',
    '.utwi .btn.sec:hover{background:#f7f8fa}',
    '.utwi .btn.peligro{background:#8A0F2A;border-color:#8A0F2A}',
    '.utwi .btn.mini{padding:6px 11px;font-size:12px}',
    '.utwi .chip{padding:6px 11px;border:1px solid var(--linea);border-radius:999px;background:#fff;color:var(--tx2);cursor:pointer;font:inherit;font-size:12.5px}',
    '.utwi .chip.on{background:var(--tx);border-color:var(--tx);color:#fff}',
    '.utwi .tag{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;margin:2px 4px 2px 0;border-radius:999px;background:#eef1f5;color:#48505c;font-size:11.5px}',
    '.utwi .tag button{border:0;background:transparent;color:inherit;cursor:pointer;font-size:13px;line-height:1;padding:0}',
    '.utwi .tag.vino{background:#fdeef1;color:#a1102f}',
    '.utwi .tag.dorado{background:#fdf3e3;color:#8a5b00}',
    '.utwi .tag.verde{background:#e8f6ef;color:#0b7a4b}',
    '.utwi .tag.azul{background:#e8f1fd;color:#13538f}',
    '.utwi .tag.morado{background:#f1ecfd;color:#5b3aa8}',
    '.utwi .tag.naranjo{background:#fdf0e8;color:#9a4a12}',
    '.utwi .acciones{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;padding:10px 13px;border:1px solid var(--crim);border-radius:11px;background:var(--crimSoft)}',
    '.utwi .acciones select{width:auto;min-width:170px}',
    '.utwi .punto-color{display:inline-block;width:11px;height:11px;border-radius:50%;margin-right:7px;vertical-align:-1px}',
    '.utwi .pill{display:inline-block;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:600}',
    '.utwi .pill.ok{background:var(--okSoft);color:var(--ok)}',
    '.utwi .pill.warn{background:var(--warnSoft);color:var(--warn)}',
    '.utwi .pill.gris{background:#eef1f5;color:#5b6472}',
    '.utwi .pill.crim{background:var(--crimSoft);color:var(--crim)}',
    /* tablas y listas */
    '.utwi .tabla{width:100%;border-collapse:collapse;font-size:13.5px}',
    '.utwi .tabla th{padding:9px 8px;border-bottom:1px solid var(--linea);color:var(--tx2);font-size:11.5px;font-weight:600;text-align:left;text-transform:uppercase;letter-spacing:.4px}',
    '.utwi .tabla td{padding:10px 8px;border-bottom:1px solid #f0f2f5;vertical-align:middle}',
    '.utwi .tabla tr:hover td{background:#fafbfc}',
    '.utwi .tabla tr.on td{background:var(--crimSoft)}',
    '.utwi .tabla input[type=checkbox]{width:16px;height:16px;accent-color:var(--crim)}',
    '.utwi .scroll{max-height:460px;overflow:auto;border:1px solid var(--linea);border-radius:12px;background:var(--panel)}',
    '.utwi .dim{color:var(--tx2);font-size:12.5px}',
    /* bandeja de WhatsApp */
    '.utwi .wa{display:grid;grid-template-columns:minmax(240px,330px) 1fr;gap:12px;align-items:start}',
    '.utwi .wa-lista{max-height:calc(100vh - 230px);min-height:320px}',
    '.utwi .wa-chat{display:block;width:100%;padding:10px 12px;border:0;border-bottom:1px solid #f0f2f5;background:transparent;text-align:left;cursor:pointer;font:inherit;color:var(--tx)}',
    '.utwi .wa-chat:hover{background:#fafbfc}.utwi .wa-chat.on{background:var(--crimSoft)}',
    '.utwi .wa-chat b{display:flex;justify-content:space-between;gap:8px;font-weight:620}.utwi .wa-chat b span{font-weight:400;color:var(--tx3);font-size:11.5px;white-space:nowrap}',
    '.utwi .wa-chat p{margin:2px 0 0;color:var(--tx2);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.utwi .wa-msgs{height:calc(100vh - 400px);min-height:300px;max-height:none;padding:12px;display:flex;flex-direction:column;gap:6px;background:#f3f0ec}',
    '.utwi .wa-m{max-width:78%;padding:7px 10px;border-radius:12px;background:#fff;font-size:13.5px;line-height:1.45;white-space:pre-wrap;word-break:break-word;box-shadow:0 1px 1px rgba(0,0,0,.06)}',
    '.utwi .wa-m.equipo{align-self:flex-end;background:#dff5e4}.utwi .wa-m.mal{background:#fdeef1}',
    '.utwi .wa-m small{display:block;margin-top:3px;color:var(--tx3);font-size:10.5px;text-align:right}',
    '.utwi .wa-dia{align-self:center;padding:2px 10px;border-radius:999px;background:#e6e1da;color:#5b6472;font-size:11px}',
    '.utwi .wa-caja{display:flex;gap:8px;align-items:flex-end;margin-top:10px}.utwi .wa-caja textarea{min-height:64px;height:64px}',
    '.utwi .wa-volver{display:none}',
    '@media(max-width:820px){.utwi .wa{grid-template-columns:1fr}.utwi .wa.abierto .wa-col1{display:none}.utwi .wa:not(.abierto) .wa-col2{display:none}.utwi .wa-volver{display:inline-flex}.utwi .wa-msgs{height:calc(100vh - 380px)}.utwi .wa-m{max-width:88%}}',
    '.utwi .mini{color:var(--tx3);font-size:11.5px}',
    /* mensajes */
    '.utwi .msj{margin:0 0 12px;padding:10px 13px;border-radius:10px;background:var(--okSoft);color:var(--ok);font-size:13px}',
    '.utwi .msj.err{background:#fdeef1;color:#a1102f}',
    '.utwi .msj:empty{display:none}',
    /* previa */
    '.utwi .previa{width:100%;height:600px;border:1px solid var(--linea);border-radius:12px;background:#f4efec}',
    '.utwi .previa.editor{height:760px;background:#0a0708;border-color:#E2123F}',
    '.utwi .previa.movil{width:390px;max-width:100%;margin:0 auto;display:block}',
    '.utwi .ayuda{margin:8px 0 0;color:var(--tx2);font-size:12px;line-height:1.8}',
    '.utwi .ayuda code{padding:2px 6px;border:1px solid var(--linea);border-radius:5px;background:#fff;font-size:11.5px;color:#374151}',
    '.utwi .barra{display:flex;flex-wrap:wrap;gap:5px;margin:0 0 6px}',
    '.utwi .barra button{padding:5px 10px;border:1px solid var(--linea);border-radius:7px;background:#fff;color:var(--tx2);cursor:pointer;font:inherit;font-size:12px}',
    '.utwi .barra button:hover{background:#f2f4f7;color:var(--tx)}',
    '.utwi .barra.emojis button{padding:3px 6px;font-size:17px;line-height:1;border-color:transparent;background:transparent}',
    '.utwi .barra.emojis button:hover{background:#f2f4f7}',
    /* ficha lateral */
    '.utwi .velo{position:fixed;inset:0;z-index:99998;background:rgba(17,24,39,.35)}',
    '.utwi .cotizador{display:block;width:100%;height:calc(100vh - 150px);min-height:640px;border:1px solid var(--linea);border-radius:12px;background:#fff}',
    '.utwi .cotlista{margin-bottom:12px;max-height:320px}',
    '.utwi .nt-item{display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;padding:8px 6px;border:0;border-top:1px solid #f0f2f5;background:transparent;color:var(--tx);cursor:pointer;font:inherit;font-size:13.5px;text-align:left}',
    '.utwi .nt-item:hover{background:#fafbfc}.utwi .nt-item b{white-space:nowrap}',
    '.utwi input.nt-num{width:78px;padding:6px 8px;text-align:right}.utwi input.nt-nom{min-width:150px;padding:6px 8px}',
    '.utwi .tabla td.num,.utwi .tabla th.num{text-align:right;white-space:nowrap}',
    '.utwi .neg,.utwi .kpi .neg{color:#a1102f}.utwi .kpi b span{font-size:inherit}',
    '.utwi .metrica{margin:14px 0}',
    '.utwi .pista{height:12px;border-radius:999px;background:#eef1f5;overflow:hidden;margin:6px 0 4px}',
    '.utwi .relleno{height:100%;border-radius:999px;transition:width .4s}',
    '.utwi .relleno.ok{background:var(--ok)}.utwi .relleno.warn{background:var(--warn)}.utwi .relleno.crim{background:var(--crim)}.utwi .relleno.gris{background:#b9c0cb}',
    '.utwi .veredicto{border-left:5px solid #b9c0cb;margin-bottom:6px}.utwi .veredicto.ok{border-color:var(--ok)}.utwi .veredicto.warn{border-color:var(--warn)}.utwi .veredicto.crim{border-color:var(--crim)}',
    '.utwi .ficha{position:fixed;top:0;right:0;bottom:0;z-index:99999;width:min(430px,100%);padding:20px;overflow:auto;background:#fff;box-shadow:-10px 0 40px rgba(0,0,0,.18)}',
    '.utwi .ficha.ancha{width:min(560px,100%)}',
    '.utwi .grupo{display:flex;align-items:center;gap:9px;padding:7px 4px;border-top:1px solid #f0f2f5;font-size:13.5px}',
    '.utwi .grupo input[type=checkbox]{width:16px;height:16px;flex:0 0 auto;accent-color:var(--crim)}',
    '.utwi .grupo>div{flex:1;min-width:0}',
    '.utwi .grupo .n{color:var(--tx2);font-size:12px}',
    '.utwi .grupo .sp{margin-left:auto}',
    '.utwi .pie{position:sticky;bottom:-20px;margin:16px -20px -20px;padding:12px 20px;background:#fff;border-top:1px solid var(--linea);display:flex;gap:8px;align-items:center}',
    '.utwi .dato{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid #f0f2f5;font-size:13.5px}',
    '.utwi .dato span{color:var(--tx2)}',
    '@media(max-width:1000px){.utwi .cuerpo{grid-template-columns:1fr}.utwi .lado{display:flex;gap:6px;overflow:auto;border-right:0;border-bottom:1px solid var(--linea)}.utwi .nav{width:auto;margin:0;white-space:nowrap}.utwi .nav .n{margin-left:6px}.utwi .g4,.utwi .g3,.utwi .g2{grid-template-columns:1fr 1fr}}',
    '@media(max-width:620px){.utwi .g4,.utwi .g3,.utwi .g2{grid-template-columns:1fr}.utwi .previa{height:460px}}',
    '@media(max-width:900px){.utwi #utwi-nt-grid{grid-template-columns:minmax(0,1fr)!important}.utwi #utwi-nt-lista{max-height:260px!important}}',
    /* telefono: sin marco exterior, menu pegado arriba, botones a lo ancho, letra de 16px en los campos (iOS no hace zoom) */
    '@media(max-width:620px){.utwi{width:100%;margin:0;border:0;border-radius:0}.utwi .top{padding:10px 12px}.utwi .panel{padding:12px}.utwi .card{padding:12px}',
    '  .utwi .lado{position:sticky;top:0;z-index:5;padding:8px}.utwi .nav{padding:8px 10px;font-size:13px;white-space:nowrap}',
    '  .utwi .cab .sp{margin-left:0;width:100%}.utwi .cab .sp .btn{flex:1 1 auto;justify-content:center}',
    '  .utwi input,.utwi textarea,.utwi select{font-size:16px}.utwi .tabla{font-size:13px}.utwi .tabla th,.utwi .tabla td{padding:8px 6px}',
    '  .utwi .cotizador{height:calc(100vh - 120px);min-height:520px}.utwi .acciones select{min-width:0;flex:1}.utwi .kpi b{font-size:22px}}',
  ].join('\n');

  // ==========================================================================
  // 3) Arranque
  // ==========================================================================

  var host = document.getElementById('utw-intranet');
  if (!host) {
    host = document.createElement('div');
    host.id = 'utw-intranet';
    (AQUI && AQUI.parentNode ? AQUI.parentNode : document.body).appendChild(host);
  }
  var estilo = document.createElement('style');
  estilo.textContent = CSS;
  document.head.appendChild(estilo);
  host.innerHTML = '<div class="utwi"><div class="panel"><p class="dim">Cargando ' + (SOLO_ADM ? 'la administración' : 'la intranet') + '…</p></div></div>';
  if (SOLO_ADM) { S.vista = 'admin'; document.title = 'Administración · Up to Wine'; }

  var cdn = document.createElement('script');
  cdn.src = CDN;
  cdn.onerror = function () {
    host.innerHTML = '<div class="utwi"><div class="panel"><p class="msj err">No se pudo cargar la librería de la base de datos. Recarga la página.</p></div></div>';
  };
  cdn.onload = function () {
    sb = window.supabase.createClient(SB_URL, SB_ANON, { auth: { persistSession: true, autoRefreshToken: true } });
    sb.auth.getSession().then(function (r) { entrar(r.data.session); });
    window.addEventListener('message', recibirCotizacion);
    sb.auth.onAuthStateChange(function (evento, ses) {
      // el enlace del correo de recuperacion abre la intranet con una sesion temporal: pedimos la clave nueva
      if (evento === 'PASSWORD_RECOVERY') S.recuperar = true;
      entrar(ses);
    });
  };
  document.head.appendChild(cdn);

  function entrar(sesion) {
    S.sesion = sesion; S.listo = true;
    if (!sesion) { S.admin = false; S.dueno = false; pintar(); return; }
    sb.from('profiles').select('admin').eq('id', sesion.user.id).maybeSingle().then(function (r) {
      S.admin = !!(r.data && r.data.admin);
      pintar();
      if (S.admin && !SOLO_ADM) { cargarContactos(); cargarPlantillas(); cargarSegmentos(); cargarCampanas(); cargarMetricas(); cargarCola(); cargarEtiquetas(); cargarCotizaciones(); cargarListaPrecios(); cargarBandeja(true); vigilarBandeja(); }
      // Administración: solo quien está en adm_duenos (lo decide la base, no este archivo)
      if (S.admin) sb.rpc('es_dueno').then(function (d) { S.dueno = d.data === true; S.duenoVisto = true; pintar(); if (S.dueno && SOLO_ADM) cargarAdmin(); });
    });
  }

  function aviso(t, tipo) { S.msj = t; S.err = tipo === 'err'; pintar(); }

  // ==========================================================================
  // 4) Datos
  // ==========================================================================

  var COLS = 'id,nombre,email,celular,rut,comuna,origen,etiquetas,notas,n_pedidos,total_gastado,ultima_compra,baja,baja_motivo,correo_invalido,creado,club_estado,club_canal,club_plan,club_monto,club_alta,club_ultimo_pago,club_baja';

  // Una sola función arma la consulta: la usan la lista, los segmentos y el envío.
  function consulta(f) {
    var sel = sb.from('contactos').select(COLS).order(f.porId ? 'id' : 'actualizado', { ascending: !!f.porId }).limit(1000);
    if (f.q && f.q.trim()) sel = sel.or('nombre.ilike.%' + f.q.trim() + '%,email.ilike.%' + f.q.trim() + '%,celular.ilike.%' + f.q.trim() + '%');
    if (f.origen) sel = sel.contains('origen', [f.origen]);
    if (f.etiqueta) sel = sel.contains('etiquetas', [f.etiqueta]);
    if (f.excluir) sel = sel.not('etiquetas', 'cs', arregloPg(f.excluir));   // etiquetas nunca es null
    if (f.compras === 'con') sel = sel.gt('n_pedidos', 0);
    if (f.compras === 'sin') sel = sel.eq('n_pedidos', 0);
    if (f.compras === 'dormidos') {
      var hace90 = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
      sel = sel.gt('n_pedidos', 0).lt('ultima_compra', hace90);
    }
    if (f.club === 'socio') sel = sel.in('club_estado', ['al_dia', 'moroso', 'inactivo']);
    else if (f.club === 'nosocio') sel = sel.is('club_estado', null);
    else if (f.club) sel = sel.eq('club_estado', f.club);
    // estado: '' = activos; 'baja' = quienes se dieron de baja; 'invalido' = correo que rebota duro
    if (f.estado === 'baja') sel = sel.eq('baja', true);
    else if (f.estado === 'invalido') sel = sel.eq('correo_invalido', true);
    else if (f.activos !== false) sel = sel.eq('baja', false);
    return sel;
  }

  // Para enviar hace falta la lista entera: el servidor entrega 1.000 filas por respuesta,
  // así que se pide de a páginas, en orden fijo por id para no saltar ni repetir a nadie.
  function consultaCompleta(f) {
    var filas = [];
    function pagina(desde) {
      return consulta(Object.assign({}, f, { porId: true })).range(desde, desde + 999).then(function (r) {
        if (r.error) throw new Error('No pudimos leer los destinatarios: ' + r.error.message);
        filas = filas.concat(r.data || []);
        return (r.data || []).length === 1000 ? pagina(desde + 1000) : filas;
      });
    }
    return pagina(0);
  }

  function filtroActual() { return { q: S.q, origen: S.origen, etiqueta: S.etiqueta, excluir: S.excluir, compras: S.compras, club: S.club, estado: S.estado }; }

  function cargarContactos() {
    return consulta(filtroActual()).then(function (r) {
      if (r.error) return aviso('No pudimos leer los contactos: ' + r.error.message, 'err');
      S.contactos = r.data || []; recordarNombres(S.contactos); pintar();
    });
  }

  function cargarMetricas() {
    var hace30 = new Date(Date.now() - 30 * 86400000).toISOString();
    return Promise.all([
      sb.from('contactos').select('id', { count: 'exact', head: true }),
      sb.from('contactos').select('id', { count: 'exact', head: true }).not('email', 'is', null).eq('baja', false),
      sb.from('contactos').select('id', { count: 'exact', head: true }).not('celular', 'is', null).eq('baja', false),
      sb.from('contactos').select('id', { count: 'exact', head: true }).eq('baja', true),
      sb.from('correos_enviados').select('id', { count: 'exact', head: true }).gte('creado', hace30).eq('estado', 'enviado'),
      sb.from('contactos').select('id', { count: 'exact', head: true }).gt('n_pedidos', 0),
      sb.from('contactos').select('id', { count: 'exact', head: true }).eq('club_estado', 'al_dia'),
      sb.from('contactos').select('id', { count: 'exact', head: true }).eq('club_estado', 'moroso'),
      sb.from('membresias_eventos').select('id', { count: 'exact', head: true }).gte('fecha', hace30).eq('a', 'al_dia').is('de', null),
      sb.from('membresias_eventos').select('id', { count: 'exact', head: true }).gte('fecha', hace30).eq('a', 'baja'),
      sb.from('membresias_eventos').select('id,canal,de,a,fecha,contacto:contacto_id(id,nombre,email,club_plan)').order('fecha', { ascending: false }).limit(12),
    ]).then(function (rs) {
      S.metricas = {
        total: rs[0].count || 0, conCorreo: rs[1].count || 0, conCelular: rs[2].count || 0,
        bajas: rs[3].count || 0, correos30: rs[4].count || 0, compradores: rs[5].count || 0,
        sociosAlDia: rs[6].count || 0, morosos: rs[7].count || 0, altas30: rs[8].count || 0, bajas30: rs[9].count || 0,
      };
      S.eventos = rs[10].data || [];
      pintar();
    });
  }

  function cargarPlantillas() {
    return sb.from('plantillas').select('*').eq('archivada', false).order('nombre').then(function (r) {
      S.plantillas = r.error ? [] : (r.data || []); pintar();
    });
  }

  function cargarSegmentos() {
    return sb.from('segmentos').select('*').order('nombre').then(function (r) {
      S.segmentos = r.error ? [] : (r.data || []); pintar();
    });
  }

  function cargarCampanas() {
    return Promise.all([
      sb.from('campanas').select('*').order('actualizado', { ascending: false }).limit(60),
      sb.from('campanas_metricas').select('*'),
    ]).then(function (rs) {
      S.campanas = rs[0].error ? [] : (rs[0].data || []);
      S.metricasCampana = {};
      (rs[1].data || []).forEach(function (m) { S.metricasCampana[m.campana_id] = m; });
      pintar();
    });
  }
  // "80 entregados · 31 abiertos · 9 clics · 2 rebotes · 1 baja" (lo que llego por el webhook de Resend)
  function resumenMetricas(c) {
    var m = (S.metricasCampana || {})[c.id];
    if (!m || c.canal !== 'correo') return '';
    var partes = [];
    if (m.entregados) partes.push(m.entregados + ' entregados');
    if (m.abiertos) partes.push('<b>' + m.abiertos + '</b> abiertos');
    if (m.clics) partes.push('<b>' + m.clics + '</b> clics');
    if (m.rebotados) partes.push('<span class="pill warn">' + m.rebotados + ' rebote' + (m.rebotados > 1 ? 's' : '') + '</span>');
    if (m.quejas) partes.push('<span class="pill warn">' + m.quejas + ' spam</span>');
    if (m.bajas) partes.push('<span class="pill gris">' + m.bajas + ' baja' + (m.bajas > 1 ? 's' : '') + '</span>');
    return partes.length ? '<div class="mini" style="margin-top:3px">' + partes.join(' · ') + '</div>' : '';
  }
  // lo que paso con un correo despues de salir, como pastillas
  function pillsCorreo(m) {
    var out = '';
    if (m.rebotado) out += ' <span class="pill warn">rebotó</span>';
    else if (m.abierto) out += ' <span class="pill ok">abierto' + (m.clic ? ' · clic' : '') + '</span>';
    else if (m.entregado) out += ' <span class="pill gris">entregado</span>';
    if (m.queja) out += ' <span class="pill warn">spam</span>';
    if (m.baja) out += ' <span class="pill gris">baja</span>';
    return out;
  }

  function cargarHistorial() {
    return sb.from('crm_mensajes').select('*').order('creado', { ascending: false }).limit(150).then(function (r) {
      S.historial = r.error ? [] : (r.data || []); pintar();
    });
  }

  function cargarCola() {
    return sb.from('whatsapp_outbox').select('estado').order('id', { ascending: false }).limit(200).then(function (r) {
      var f = r.data || [], n = function (e) { return f.filter(function (x) { return x.estado === e; }).length; };
      S.cola = { pendientes: n('pendiente'), encolados: n('encolado'), enviados: n('enviado'), fallidos: n('fallido') + n('rechazado') };
      pintar();
    });
  }

  function cargarEtiquetas() {
    return sb.rpc('crm_etiquetas').then(function (r) {
      S.etiquetas = r.error ? [] : (r.data || []);
      pintar();
    });
  }

  function colorDe(nombre) {
    var e = S.etiquetas.filter(function (x) { return x.nombre === nombre; })[0];
    return (e && e.color) || 'gris';
  }

  function tag(nombre, extra) {
    return '<span class="tag ' + colorDe(nombre) + '">' + esc(nombre) + (extra || '') + '</span>';
  }

  // Etiquetar o desetiquetar todo lo seleccionado de una vez.
  function etiquetarSeleccion(etiqueta, quitar) {
    var ids = Object.keys(S.sel).filter(function (k) { return S.sel[k]; }).map(Number);
    if (!ids.length || !etiqueta) return;
    sb.rpc('crm_etiquetar', { p_ids: ids, p_etiqueta: etiqueta, p_quitar: !!quitar }).then(function (r) {
      if (r.error) return aviso(r.error.message, 'err');
      aviso((quitar ? 'Quitamos' : 'Pusimos') + ' "' + etiqueta + '" en ' + r.data + ' contacto(s).');
      cargarContactos(); cargarEtiquetas();
    });
  }

  function renombrarEtiqueta(vieja) {
    var nueva = window.prompt('Nuevo nombre para "' + vieja + '" (cambia en todos los contactos)', vieja);
    if (!nueva || !nueva.trim() || nueva.trim() === vieja) return;
    sb.rpc('crm_renombrar_etiqueta', { p_vieja: vieja, p_nueva: nueva.trim() }).then(function (r) {
      if (r.error) return aviso(r.error.message, 'err');
      aviso('Renombrada en ' + r.data + ' contacto(s).');
      if (S.etiqueta === vieja) S.etiqueta = nueva.trim();
      cargarContactos(); cargarEtiquetas();
    });
  }

  function borrarEtiqueta(nombre, cuantos) {
    if (!window.confirm('¿Eliminar la etiqueta "' + nombre + '"?\n\nSe la quitamos a ' + cuantos + ' contacto(s). Los contactos NO se borran.')) return;
    sb.rpc('crm_borrar_etiqueta', { p_nombre: nombre }).then(function (r) {
      if (r.error) return aviso(r.error.message, 'err');
      aviso('Etiqueta eliminada de ' + r.data + ' contacto(s).');
      if (S.etiqueta === nombre) S.etiqueta = '';
      cargarContactos(); cargarEtiquetas();
    });
  }

  function colorEtiqueta(nombre, color) {
    sb.rpc('crm_color_etiqueta', { p_nombre: nombre, p_color: color }).then(function (r) {
      if (r.error) return aviso(r.error.message, 'err');
      cargarEtiquetas();
    });
  }

  function crearEtiqueta(nombre, color) {
    return sb.from('etiquetas').insert({ nombre: nombre, color: color || 'gris' }).then(function (r) {
      if (r.error) return aviso(/duplicate|unique/i.test(r.error.message) ? 'Esa etiqueta ya existe.' : r.error.message, 'err');
      aviso('Etiqueta "' + nombre + '" creada. Ya puedes ponérsela a los contactos.');
      cargarEtiquetas();
    });
  }

  // ==========================================================================
  // 5) Acciones
  // ==========================================================================

  // Dos viajes: tienda + app primero, el club despues (Reveniu y Mercado Pago tardan).
  // Fichas importadas de una planilla con el +56 convertido en formula: el nombre llega como
  // "Ana Perez =+56 Santiago". La RPC primero cuenta y, tras confirmar, corrige (nombre limpio,
  // ciudad a la comuna; con eso el trigger pone la region).
  function limpiarImportados() {
    S.ocupado = true; aviso('Revisando fichas…');
    sb.rpc('crm_limpiar_importados', { p_aplicar: false }).then(function (r) {
      var d = (r.data && r.data[0]) || {};
      if (r.error) { S.ocupado = false; return aviso(r.error.message, 'err'); }
      if (!d.fichas) { S.ocupado = false; return aviso('No hay fichas con el teléfono o la ciudad pegados al nombre.'); }
      if (!confirm(d.fichas + ' fichas tienen el teléfono y la ciudad pegados al nombre (ej. "Ana Pérez =+56 Santiago"). ¿Dejar solo el nombre y pasar la ciudad a la comuna?')) { S.ocupado = false; return pintar(); }
      return sb.rpc('crm_limpiar_importados', { p_aplicar: true }).then(function (r2) {
        S.ocupado = false;
        var e = (r2.data && r2.data[0]) || {};
        if (r2.error) return aviso(r2.error.message, 'err');
        aviso(e.corregidas + ' fichas corregidas: nombre limpio y ciudad en la comuna.');
        cargarContactos(); cargarEtiquetas();
      });
    });
  }

  function sincronizar() {
    S.ocupado = true; aviso('Sincronizando tienda y app…');
    sb.functions.invoke('intranet', { body: { accion: 'crm-sync' } }).then(function (r) {
      var d = r.data || {};
      if (r.error || !d.ok) { S.ocupado = false; return aviso(d.error || (r.error && r.error.message) || 'No se pudo sincronizar la tienda.', 'err'); }
      aviso('Tienda: ' + d.jumpseller + ' · app: ' + d.socios + ' · con compras: ' + (d.con_compras || 0) + '. Ahora el club (Reveniu y Mercado Pago)…');
      cargarContactos();
      return sb.functions.invoke('intranet', { body: { accion: 'club-sync' } }).then(function (r2) {
        S.ocupado = false;
        var c = r2.data || {};
        if (r2.error || !c.ok) return aviso(c.error || (r2.error && r2.error.message) || 'El club no se pudo sincronizar.', 'err');
        var rv = c.reveniu || {}, mp = c.mercadopago || {};
        aviso('Club al día: Reveniu ' + (rv.guardadas || 0) + ' suscripciones · Mercado Pago ' + (mp.guardados || 0) + ' suscriptores · ' +
          (c.reclasificados || 0) + ' cambios de estado por fecha.');
        cargarContactos(); cargarMetricas(); cargarEtiquetas();
      });
    });
  }

  function guardarContacto(campos, id) {
    var p = id
      ? sb.from('contactos').update(Object.assign({ actualizado: new Date().toISOString() }, campos)).eq('id', id)
      : sb.rpc('crm_guardar_contacto', { p_nombre: campos.nombre || '', p_email: campos.email || null, p_celular: campos.celular || null, p_origen: 'manual' });
    return p.then(function (r) {
      if (r.error) return aviso(r.error.message, 'err');
      if (!id && !r.data) return aviso('Falta un correo o un celular válido.', 'err');
      aviso('Contacto guardado.');
      cargarContactos();
      if (S.ficha && id === S.ficha.id) abrirFicha(id);
    });
  }

  function importarCSV(filas, mapa) {
    if (mapa.tipo === 'payku' || mapa.tipo === 'pat') return importarMembresias(filas, mapa);
    var i = 0, ok = 0, fallos = 0;
    S.ocupado = true;
    function siguiente() {
      if (i >= filas.length) {
        S.ocupado = false; S.importar = null; S.progreso = '';
        aviso('Importados ' + ok + ' contactos' + (fallos ? ' · ' + fallos + ' sin correo ni celular válido' : '') + '.');
        cargarContactos(); cargarMetricas();
        return;
      }
      var f = filas[i++];
      S.progreso = i + '/' + filas.length; pintar();
      var etiquetas = mapa.etiquetas >= 0 ? String(f[mapa.etiquetas] || '').split(/[;,|]/).map(function (t) { return t.trim(); }).filter(Boolean) : [];
      sb.rpc('crm_guardar_contacto', {
        p_nombre: mapa.nombre >= 0 ? f[mapa.nombre] : '',
        p_email: mapa.email >= 0 ? (f[mapa.email] || null) : null,
        p_celular: mapa.celular >= 0 ? (f[mapa.celular] || null) : null,
        p_origen: 'manual',
        p_rut: mapa.rut >= 0 ? (f[mapa.rut] || null) : null,
        p_comuna: mapa.comuna >= 0 ? (f[mapa.comuna] || null) : null,
      }).then(function (r) {
        if (r.error || !r.data) { fallos++; return siguiente(); }
        ok++;
        if (etiquetas.length) {
          sb.from('contactos').select('etiquetas').eq('id', r.data).maybeSingle().then(function (q) {
            var ya = (q.data && q.data.etiquetas) || [];
            var todas = ya.concat(etiquetas.filter(function (e) { return ya.indexOf(e) === -1; }));
            sb.from('contactos').update({ etiquetas: todas }).eq('id', r.data).then(siguiente);
          });
        } else siguiente();
      });
    }
    siguiente();
  }

  // Payku y PAT no tienen API: entran por su export, como membresias del club.
  function importarMembresias(filas, mapa) {
    var lista = mapa.tipo === 'payku'
      ? filas.map(function (f) { return paykuFila(f, mapa); }).filter(function (m) { return m.id_externo; })
      : patAgrupar(filas, mapa);
    var i = 0, ok = 0, fallos = 0;
    S.ocupado = true;
    function siguiente() {
      if (i >= lista.length) {
        S.ocupado = false; S.importar = null; S.progreso = '';
        aviso((mapa.tipo === 'payku' ? 'Payku: ' : 'PAT Transdata: ') + ok + ' membresía(s) registradas' + (fallos ? ' · ' + fallos + ' sin datos para identificar' : '') + '.');
        cargarContactos(); cargarMetricas();
        return;
      }
      var m = lista[i++];
      S.progreso = i + '/' + lista.length; pintar();
      sb.rpc('crm_membresia', {
        p_canal: m.canal, p_id_externo: m.id_externo, p_email: m.email || null, p_nombre: m.nombre || '',
        p_celular: m.celular || null, p_rut: m.rut || null, p_plan: m.plan || null, p_monto: m.monto,
        p_estado: m.estado, p_alta: m.alta || null, p_ultimo_pago: m.ultimo_pago || null, p_detalle: m.detalle || null,
      }).then(function (r) { if (r.error || !r.data) fallos++; else ok++; siguiente(); });
    }
    siguiente();
  }

  function exportarCSV() {
    var csv = csvSalida(S.contactos);
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'contactos-uptowine-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    aviso(S.contactos.length + ' contactos exportados a CSV.');
  }

  function guardarSegmento(nombre) {
    return sb.from('segmentos').insert({ nombre: nombre, filtro: filtroActual() }).then(function (r) {
      if (r.error) return aviso(/duplicate|unique/i.test(r.error.message) ? 'Ya existe un segmento con ese nombre.' : r.error.message, 'err');
      aviso('Segmento "' + nombre + '" guardado.');
      cargarSegmentos();
    });
  }

  function aplicarSegmento(id) {
    var s = S.segmentos.filter(function (x) { return String(x.id) === String(id); })[0];
    if (!s) return;
    var f = s.filtro || {};
    S.q = f.q || ''; S.origen = f.origen || ''; S.etiqueta = f.etiqueta || ''; S.excluir = f.excluir || ''; S.compras = f.compras || ''; S.club = f.club || '';
    cargarContactos();
  }

  function abrirFicha(id) {
    Promise.all([
      sb.from('contactos').select(COLS).eq('id', id).maybeSingle(),
      sb.from('crm_mensajes').select('*').eq('contacto_id', id).order('creado', { ascending: false }).limit(20),
      sb.from('membresias').select('canal,estado,plan,monto,alta,ultimo_pago').eq('contacto_id', id),
    ]).then(function (rs) {
      if (!rs[0].data) return aviso('No encontramos ese contacto.', 'err');
      S.ficha = rs[0].data;
      S.ficha.mensajes = rs[1].data || [];
      S.ficha.membresias = rs[2].data || [];
      pintar();
    });
  }

  // ---- destinatarios ----
  function abrirPicker() {
    S.picker = { todos: [], q: '', cargando: true }; pintar();
    consulta({ q: '', origen: '', etiqueta: '', compras: '', club: '' }).then(function (r) {
      S.picker.todos = r.data || []; recordarNombres(S.picker.todos); S.picker.cargando = false; pintar();
    });
  }
  function recordarNombres(lista) {
    lista.forEach(function (c) { S.nombres[c.id] = c.nombre || c.email || c.celular || '(sin nombre)'; });
  }
  // campañas del historial traen ids sin nombre: los pedimos una vez
  function completarNombres(ids) {
    var faltan = ids.filter(function (id) { return !S.nombres[id]; });
    if (!faltan.length) return;
    faltan.forEach(function (id) { S.nombres[id] = '…'; });
    sb.from('contactos').select('id,nombre,email,celular').in('id', faltan).then(function (r) {
      recordarNombres(r.data || []); pintar();
    });
  }
  function elegidosSet() {
    var set = {};
    (S.campana.destinatarios || []).forEach(function (id) { set[id] = true; });
    return set;
  }
  function fijarDestinatarios(set) {
    S.campana.destinatarios = Object.keys(set).filter(function (k) { return set[k]; }).map(Number);
    S.campana.segmento_id = null;   // la eleccion a mano manda sobre el segmento
    S.confirmar = false;
  }
  // agrega o quita de golpe un grupo (una etiqueta, un estado del club)
  function alternarGrupo(ids) {
    var set = elegidosSet();
    var todos = ids.length && ids.every(function (id) { return set[id]; });
    ids.forEach(function (id) { set[id] = !todos; });
    fijarDestinatarios(set); pintar();
  }

  // ---- campañas ----
  function nuevaCampana(base) {
    S.campana = Object.assign({}, VACIA, base || {});
    S.adjuntos = []; S.confirmar = false; S.vista = 'campana'; pintar();
  }

  function guardarCampana(silencioso) {
    var c = S.campana;
    if (!c) return Promise.resolve();
    var fila = {
      nombre: c.nombre || 'Sin nombre', canal: c.canal, asunto: c.asunto || null, cuerpo: c.cuerpo || '', html: c.html || null,
      segmento_id: c.segmento_id || null, destinatarios: c.destinatarios || [],
      estado: c.estado || 'borrador', programada_para: c.programada_para || null,
      actualizado: new Date().toISOString(),
    };
    var p = c.id ? sb.from('campanas').update(fila).eq('id', c.id).select().maybeSingle()
                 : sb.from('campanas').insert(fila).select().maybeSingle();
    return p.then(function (r) {
      if (r.error) return aviso(r.error.message, 'err');
      if (r.data) S.campana.id = r.data.id;
      // la campana nacio de una cotizacion: se deja enlazada en el historial del cotizador
      if (r.data && S.cotizacionDeCampana) { sb.from('cotizaciones').update({ campana_id: r.data.id }).eq('id', S.cotizacionDeCampana).then(function () {}); S.cotizacionDeCampana = null; }
      if (!silencioso) aviso('Campaña guardada como borrador.');
      cargarCampanas();
    });
  }

  function destinatariosDeCampana() {
    var c = S.campana;
    if (c.segmento_id) {
      var s = S.segmentos.filter(function (x) { return String(x.id) === String(c.segmento_id); })[0];
      return consultaCompleta(Object.assign({ q: '', origen: '', etiqueta: '', compras: '', club: '' }, (s && s.filtro) || {}));
    }
    if (c.destinatarios && c.destinatarios.length) {
      // de a 300 ids: cabe en la URL y cada respuesta queda bajo el tope de 1.000 filas
      var trozos = [];
      for (var i = 0; i < c.destinatarios.length; i += 300) trozos.push(c.destinatarios.slice(i, i + 300));
      return Promise.all(trozos.map(function (ids) {
        return sb.from('contactos').select(COLS).in('id', ids).eq('baja', false).then(function (r) {
          if (r.error) throw new Error('No pudimos leer los destinatarios: ' + r.error.message);
          return r.data || [];
        });
      })).then(function (ls) { return [].concat.apply([], ls); });
    }
    return Promise.resolve([]);
  }

  // Una sola vez por destino: varios contactos pueden compartir celular (la misma
  // persona cargada desde distintas fuentes) y sin esto le llegaba un mensaje por cada uno.
  function alcanzables(lista, canal) {
    var visto = {};
    return lista.filter(function (c) {
      var k = canal === 'correo'
        ? (c.email && !c.correo_invalido ? String(c.email).trim().toLowerCase() : '')
        : fonoWhatsApp(c.celular);
      if (!k || visto[k]) return false;
      visto[k] = true;
      return true;
    });
  }

  function enviarPrueba() {
    var yo = S.sesion.user.email;
    var quien = { nombre: 'Prueba', email: yo, comuna: 'Santiago' };
    aviso('Enviando la prueba a ' + yo + '…');
    sb.functions.invoke('intranet', { body: {
      accion: 'correo', para: yo, asunto: '[PRUEBA] ' + personalizar(S.campana.asunto || '(sin asunto)', quien),
      html: correoDe(S.campana, quien).html, texto: correoDe(S.campana, quien).texto,
      adjuntos: S.adjuntos.map(function (a) { return { filename: a.nombre, content: a.base64 }; }),
    } }).then(function (r) {
      var d = r.data || {};
      if (r.error || !d.ok) return aviso('La prueba no salió: ' + (d.error || (r.error && r.error.message)), 'err');
      aviso('Prueba enviada a ' + yo + '. Revisa cómo se ve antes de mandarla a todos.');
    });
  }

  // Prueba de WhatsApp: un solo mensaje al celular de prueba guardado en este
  // navegador (no en el código: intranet.js es público). Sin número guardado, o con
  // Mayús+clic, lo pregunta. No puede ser el número del negocio: el bot no se escribe a sí mismo.
  var FONO_PRUEBA = 'utwi.prueba.fono', FONO_NEGOCIO = '56931737400';
  function enviarPruebaWhatsApp(ev) {
    var previo = '';
    try { previo = localStorage.getItem(FONO_PRUEBA) || ''; } catch (e) {}
    var raw = previo && !(ev && ev.shiftKey) ? previo
      : window.prompt('¿A qué celular mando la prueba? (ej. 9 1234 5678)', previo);
    if (raw === null) return;
    var numero = fonoWhatsApp(raw);
    if (!numero) return aviso('Ese número no parece un celular chileno (9 dígitos que parten con 9).', 'err');
    if (numero === FONO_NEGOCIO) return aviso('Ese es el número del negocio, desde donde sale el WhatsApp: usa tu celular personal.', 'err');
    try { localStorage.setItem(FONO_PRUEBA, raw); } catch (e) {}
    var quien = { nombre: 'Prueba', celular: numero, comuna: 'Santiago' };
    aviso('Encolando la prueba para ' + numero + '…');
    subirDocumentoWhatsApp().then(function (rutaPdf) {
      return sb.from('whatsapp_outbox').insert({
        numero: numero, nombre: 'Prueba intranet',
        texto: '[PRUEBA]\n' + textoWhatsApp(personalizar(S.campana.cuerpo, quien)), por: 'intranet-prueba',
        datos: rutaPdf ? { archivo: rutaPdf, nombre: S.adjuntos[0].nombre } : {},
      });
    }).then(function (r) {
      if (r.error) return aviso('La prueba no se encoló: ' + r.error.message, 'err');
      aviso('Prueba encolada para ' + numero + '. El bot la manda en 1 a 2 minutos.');
    }).catch(function (e) { aviso(e.message, 'err'); });
  }

  // Envío en lote: uno por uno, con el nombre de cada quien y un ritmo tranquilo.
  // El PDF de una campaña de WhatsApp se sube una sola vez al bucket privado;
  // el puente del VPS lo baja con la service key y se lo entrega al bot con el
  // texto como leyenda. Devuelve la ruta dentro del bucket (o null si no hay).
  function subirDocumentoWhatsApp() {
    var a = S.adjuntos[0];
    if (!a || S.campana.canal !== 'whatsapp') return Promise.resolve(null);
    var bytes = Uint8Array.from(atob(a.base64), function (c) { return c.charCodeAt(0); });
    var ext = (a.nombre.match(/\.(pdf|jpe?g|png)$/i) || ['', 'pdf'])[1].toLowerCase();
    var ruta = 'wa/campana-' + (S.campana.id || 'nueva') + '-' + Date.now() + '.' + ext;
    // el bot decide por la extension: jpg/png salen como foto con leyenda, pdf como documento
    return sb.storage.from('intranet').upload(ruta, bytes, { contentType: a.tipo || 'application/pdf', upsert: false })
      .then(function (r) {
        if (r.error) throw new Error('No se pudo subir el archivo: ' + r.error.message);
        return ruta;
      });
  }

  // 'YYYY-MM-DDTHH:MM' en hora local, para <input type="datetime-local">
  function fechaLocal(d) {
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fechaHora(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return d.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' }) + ' a las ' + d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  }

  // Programar: se personaliza cada mensaje ahora y queda en envios_programados; el cron del
  // servidor los manda a la hora (correo por Resend, WhatsApp a la cola del bot). Asi no hace
  // falta tener la intranet abierta. La lista de destinatarios queda congelada en este momento.
  function programarCampana(cuandoLocal) {
    var cuando = new Date(cuandoLocal);
    if (isNaN(cuando.getTime())) return aviso('Elige fecha y hora.', 'err');
    if (cuando.getTime() < Date.now() + 60000) return aviso('La hora tiene que ser al menos un minuto en el futuro.', 'err');
    S.programar = null; S.confirmar = false; S.ocupado = true; S.progreso = ''; pintar();
    var esCorreo = S.campana.canal === 'correo';
    Promise.all([destinatariosDeCampana(), subirDocumentoWhatsApp()]).then(function (rs) {
      var lista = alcanzables(rs[0], S.campana.canal), rutaPdf = rs[1];
      if (!lista.length) { S.ocupado = false; pintar(); return aviso('No hay destinatarios alcanzables.', 'err'); }
      S.campana.estado = 'programada'; S.campana.programada_para = cuando.toISOString();
      return guardarCampana(true).then(function () {
        if (!S.campana.id) throw new Error('No se pudo guardar la campaña.');
        var filas = lista.map(function (c) {
          if (esCorreo) {
            var m = correoDe(S.campana, c);
            return { campana_id: S.campana.id, contacto_id: c.id, canal: 'correo', para: String(c.email).trim(), nombre: c.nombre || null,
              asunto: personalizar(S.campana.asunto, c), html: m.html, texto: m.texto, enviar_en: cuando.toISOString() };
          }
          return { campana_id: S.campana.id, contacto_id: c.id, canal: 'whatsapp', para: fonoWhatsApp(c.celular), nombre: c.nombre || '?',
            texto: textoWhatsApp(personalizar(S.campana.cuerpo, c)), datos: rutaPdf ? { archivo: rutaPdf, nombre: S.adjuntos[0].nombre } : {}, enviar_en: cuando.toISOString() };
        });
        var i = 0;
        function lote() {
          if (i >= filas.length) return Promise.resolve();
          var trozo = filas.slice(i, i + 50); i += 50;
          S.progreso = Math.min(i, filas.length) + '/' + filas.length; pintar();
          return sb.from('envios_programados').insert(trozo).then(function (r) { if (r.error) throw new Error(r.error.message); return lote(); });
        }
        return lote().then(function () {
          // los adjuntos del correo se guardan una vez por campana
          return sb.from('campanas').update({ adjuntos: esCorreo ? S.adjuntos.map(function (a) { return { filename: a.nombre, content: a.base64 }; }) : [] }).eq('id', S.campana.id);
        }).then(function () {
          S.ocupado = false; S.progreso = '';
          aviso(filas.length + (esCorreo ? ' correo(s) programado(s)' : ' WhatsApp programado(s)') + ' para el ' + fechaHora(cuando.toISOString()) + '.');
          cargarCampanas();
        });
      });
    }).catch(function (e) {
      S.ocupado = false; S.progreso = '';
      S.campana.estado = 'borrador'; S.campana.programada_para = null;
      aviso(String(e.message || e), 'err');
    });
  }
  function desprogramarCampana() {
    if (!S.campana.id) return;
    S.ocupado = true; pintar();
    sb.from('envios_programados').delete().eq('campana_id', S.campana.id).eq('estado', 'pendiente').then(function (r) {
      if (r.error) throw new Error(r.error.message);
      S.campana.estado = 'borrador'; S.campana.programada_para = null;
      return sb.from('campanas').update({ estado: 'borrador', programada_para: null, adjuntos: [], actualizado: new Date().toISOString() }).eq('id', S.campana.id);
    }).then(function () {
      S.ocupado = false; aviso('Programación cancelada: la campaña vuelve a borrador.'); cargarCampanas();
    }).catch(function (e) { S.ocupado = false; aviso(String(e.message || e), 'err'); });
  }

  function enviarCampana() {
    S.confirmar = false; S.ocupado = true; pintar();
    Promise.all([destinatariosDeCampana(), subirDocumentoWhatsApp()]).then(function (rs) {
      var todos = rs[0], rutaPdf = rs[1];
      var lista = alcanzables(todos, S.campana.canal), i = 0, ok = 0, fallos = [];
      if (!lista.length) { S.ocupado = false; return aviso('No hay destinatarios alcanzables.', 'err'); }
      S.campana.estado = 'enviando';
      guardarCampana(true);

      function siguiente() {
        if (i >= lista.length) {
          S.ocupado = false; S.progreso = '';
          S.campana.estado = 'enviada';
          sb.from('campanas').update({ estado: 'enviada', enviados: ok, fallidos: fallos.length, enviada_at: new Date().toISOString() })
            .eq('id', S.campana.id).then(function () { cargarCampanas(); });
          aviso(S.campana.canal === 'correo'
            ? ok + ' correo(s) enviado(s).' + (fallos.length ? ' Fallaron ' + fallos.length + ': ' + fallos.slice(0, 3).join(' · ') : '')
            : ok + ' mensaje(s) en la cola — el bot los manda con su ritmo.' + (fallos.length ? ' Quedaron fuera ' + fallos.length : ''),
            fallos.length ? 'err' : 'ok');
          cargarCola(); cargarMetricas();
          return;
        }
        var c = lista[i++];
        S.progreso = i + '/' + lista.length; pintar();
        var p;
        if (S.campana.canal === 'correo') {
          p = sb.functions.invoke('intranet', { body: {
            accion: 'correo', para: c.email, asunto: personalizar(S.campana.asunto, c), campana_id: S.campana.id || null,
            html: correoDe(S.campana, c).html, texto: correoDe(S.campana, c).texto,
            adjuntos: S.adjuntos.map(function (a) { return { filename: a.nombre, content: a.base64 }; }),
            contacto_id: c.id } })
            .then(function (r) { return (r.data && r.data.ok) ? null : ((r.data && r.data.error) || (r.error && r.error.message) || 'falló el envío'); });
        } else {
          // La tienda nunca habla con el VPS: deja la fila y el puente sale a buscarla.
          p = sb.from('whatsapp_outbox').insert({
            numero: fonoWhatsApp(c.celular), nombre: c.nombre || '?',
            texto: textoWhatsApp(personalizar(S.campana.cuerpo, c)), contacto_id: c.id, por: 'intranet',
            datos: rutaPdf ? { archivo: rutaPdf, nombre: S.adjuntos[0].nombre } : {},
          }).then(function (r) { return r.error ? r.error.message : null; });
        }
        p.then(function (error) {
          if (error) fallos.push((c.nombre || c.email || c.celular) + ': ' + error); else ok++;
          setTimeout(siguiente, S.campana.canal === 'correo' ? 600 : 0);  // Resend: 2 por segundo en el plan gratis
        });
      }
      siguiente();
    }).catch(function (e) {
      S.ocupado = false; S.progreso = '';
      aviso(String(e.message || e), 'err');
    });
  }

  function guardarPlantillaDesdeCampana(nombre) {
    return sb.from('plantillas').insert({
      nombre: nombre, canal: S.campana.canal,
      asunto: S.campana.canal === 'correo' ? S.campana.asunto : null, cuerpo: S.campana.cuerpo, html: S.campana.html || null,
    }).then(function (r) {
      if (r.error) return aviso(/duplicate|unique/i.test(r.error.message) ? 'Ya existe una plantilla con ese nombre.' : r.error.message, 'err');
      aviso('Guardada como plantilla.');
      cargarPlantillas();
    });
  }

  function sumarAdjuntos(files) {
    var tope = S.campana && S.campana.canal === 'whatsapp' ? 1 : MAX_ADJUNTOS;
    if (tope === 1) S.adjuntos = [];
    Array.prototype.forEach.call(files, function (f) {
      if (S.adjuntos.length >= tope) return aviso(tope === 1 ? 'Por WhatsApp va un solo archivo por mensaje (PDF o imagen).' : 'Máximo ' + MAX_ADJUNTOS + ' adjuntos.', 'err');
      if (tope === 1 && !/\.(pdf|jpe?g|png)$/i.test(f.name)) return aviso('Por WhatsApp solo PDF, JPG o PNG.', 'err');
      if (f.size > MAX_ADJUNTO) return aviso(f.name + ' pesa más de 8 MB.', 'err');
      var lector = new FileReader();
      lector.onload = function () {
        S.adjuntos.push({ nombre: f.name, bytes: f.size, tipo: f.type, base64: String(lector.result).split(',')[1] || '' });
        pintar();
      };
      lector.readAsDataURL(f);
    });
  }

  // ==========================================================================
  // 6) Vistas
  // ==========================================================================

  var MENU = [
    ['resumen', 'Resumen'], ['contactos', 'Contactos'], ['whatsapp', 'WhatsApp'], ['etiquetas', 'Etiquetas'],
    ['campanas', 'Campañas'], ['cotizador', 'Cotizador'], ['netos', 'Netos factura'], ['plantillas', 'Plantillas'], ['historial', 'Historial'],
  ];
  var COLORES = ['gris', 'vino', 'dorado', 'verde', 'azul', 'morado', 'naranjo'];

  function pintar() {
    if (!S.listo) return;
    if (!S.sesion) return vistaLogin();
    if (S.recuperar) return vistaNuevaClave();
    if (S.vista === 'cotizador' && $('utwi-cotizador')) return;   // el iframe se queda como esta
    if (!S.admin) {
      host.innerHTML = '<div class="utwi"><div class="panel"><h1>Solo administración</h1>' +
        '<p class="dim" style="margin:10px 0 16px">Esta sección es para el equipo de Up to Wine.</p>' +
        '<button class="btn sec" id="utwi-salir">Salir</button></div></div>';
      document.getElementById('utwi-salir').onclick = function () { sb.auth.signOut(); };
      return;
    }

    if (SOLO_ADM && !S.dueno) {
      host.innerHTML = '<div class="utwi"><div class="panel">' + (S.duenoVisto ? '<h1>Solo dueños</h1><p class="dim" style="margin:10px 0 16px">Esta página es solo para los dueños de Up to Wine.</p><a class="btn sec" href="/intranet">Ir a la intranet</a>' : '<p class="dim">Cargando la administración…</p>') + '</div></div>';
      return;
    }
    var nav = SOLO_ADM ? ADM_MENU.map(function (t) {
      return '<button class="nav' + (S.adm.tab === t[0] ? ' on' : '') + '" data-adm-tab="' + t[0] + '">' + t[1] + '</button>';
    }).join('') + '<a class="nav" style="text-decoration:none;margin-top:12px" href="/intranet">← Volver a la intranet</a>' : MENU.map(function (m) {
      var n = m[0] === 'contactos' ? (S.metricas ? S.metricas.total : S.contactos.length)
        : m[0] === 'campanas' ? S.campanas.length
        : m[0] === 'whatsapp' ? (waPendientes() || '')
        : m[0] === 'etiquetas' ? S.etiquetas.length
        : m[0] === 'plantillas' ? S.plantillas.length : '';
      return '<button class="nav' + (S.vista === m[0] || (S.vista === 'campana' && m[0] === 'campanas') ? ' on' : '') + '" data-vista="' + m[0] + '">' +
        m[1] + (n !== '' ? '<span class="n">' + n + '</span>' : '') + '</button>';
    }).join('') + (S.dueno ? '<a class="nav" style="text-decoration:none" href="/administracion">Administración ↗</a>' : '');

    var contenido = SOLO_ADM ? vistaAdmin()
      : S.vista === 'resumen' ? vistaResumen()
      : S.vista === 'etiquetas' ? vistaEtiquetas()
      : S.vista === 'contactos' ? vistaContactos()
      : S.vista === 'campanas' ? vistaCampanas()
      : S.vista === 'campana' ? vistaEditor()
      : S.vista === 'cotizador' ? vistaCotizador()
      : S.vista === 'netos' ? vistaNetos()
      : S.vista === 'whatsapp' ? vistaWhatsApp()
      : S.vista === 'plantillas' ? vistaPlantillas()
      : vistaHistorial();

    // Repintar borra el DOM y con el el scroll: se guarda y se repone, si no
    // marcar un contacto al final de la lista te devolvia arriba.
    var SCROLLS = '.scroll, .ficha, .panel';
    var scrolls = Array.prototype.map.call(host.querySelectorAll(SCROLLS), function (el) { return el.scrollTop; });
    var scrollY = window.scrollY;
    // el campo con foco (p. ej. el buscador del panel) se vuelve a enfocar tras redibujar,
    // si no, cada letra tecleada cerraba el teclado y habia que volver a hacer clic
    var activo = document.activeElement, focoId = activo && host.contains(activo) ? activo.id : '';
    var caret = focoId && activo.selectionStart != null ? activo.selectionStart : null;

    host.innerHTML = '<div class="utwi">' +
      '<div class="top"><div class="marca"><span class="punto"></span> ' + (SOLO_ADM ? 'Administración' : 'Intranet') + ' Up to Wine</div>' +
      '<div class="sp"><span>' + esc(S.sesion.user.email) + '</span>' +
      '<button class="btn sec mini" id="utwi-salir">Salir</button></div></div>' +
      '<div class="cuerpo"><div class="lado">' + nav + '</div>' +
      '<div class="panel"><p class="msj ' + (S.err ? 'err' : '') + '">' + esc(S.msj) + '</p>' + contenido + '</div></div>' +
      (S.ficha ? fichaContacto() : '') +
      (S.resultados ? panelResultados() : '') +
      (S.picker && S.vista === 'campana' ? panelDestinatarios() : '') +
      '</div>';
    Array.prototype.forEach.call(host.querySelectorAll(SCROLLS), function (el, i) { if (scrolls[i]) el.scrollTop = scrolls[i]; });
    if (scrollY) window.scrollTo(0, scrollY);
    if (focoId && $(focoId)) {
      var el = $(focoId); el.focus({ preventScroll: true });
      if (caret != null) { try { el.setSelectionRange(caret, caret); } catch (e) { /* no es de texto */ } }
    }
    conectar();
    if (S.vista === 'campana') refrescarPrevia();
  }

  function vistaLogin() {
    host.innerHTML = '<div class="utwi"><div class="panel" style="max-width:420px;margin:26px auto">' +
      '<h1>Intranet Up to Wine</h1><p class="dim" style="margin:6px 0 4px">Uso interno del equipo.</p>' +
      '<form class="card" id="utwi-login" style="margin-top:14px">' +
      '<label class="lbl" for="utwi-email">Correo</label><input id="utwi-email" type="email" autocomplete="username" inputmode="email" required>' +
      '<label class="lbl" for="utwi-clave">Contraseña</label><input id="utwi-clave" type="password" autocomplete="current-password" required>' +
      '<div style="margin-top:16px;display:flex;gap:14px;align-items:center"><button class="btn" type="submit" id="utwi-entrar">Entrar</button>' +
      '<a href="#" id="utwi-olvide" class="dim" style="font-size:13px">¿Olvidaste tu contraseña?</a></div>' +
      '<p class="msj" id="utwi-login-msj" style="margin-top:12px"></p></form></div></div>';
    var email = document.getElementById('utwi-email'), clave = document.getElementById('utwi-clave');
    var boton = document.getElementById('utwi-entrar'), salida = document.getElementById('utwi-login-msj');
    document.getElementById('utwi-olvide').onclick = function (ev) {
      ev.preventDefault();
      var correo = email.value.trim();
      if (!correo) { salida.className = 'msj err'; salida.textContent = 'Escribe tu correo arriba y vuelve a pulsar el enlace.'; email.focus(); return; }
      salida.className = 'msj'; salida.textContent = 'Enviando…';
      sb.auth.resetPasswordForEmail(correo, { redirectTo: 'https://uptowine.cl/intranet' }).then(function (r) {
        salida.className = r.error ? 'msj err' : 'msj';
        salida.textContent = r.error ? 'No pudimos enviar el correo: ' + r.error.message
          : 'Si ese correo tiene cuenta, te llegará un enlace para elegir una contraseña nueva. Revisa también el spam.';
      });
    };
    document.getElementById('utwi-login').onsubmit = function (ev) {
      ev.preventDefault();
      boton.disabled = true; salida.className = 'msj'; salida.textContent = 'Entrando…';
      sb.auth.signInWithPassword({ email: email.value.trim(), password: clave.value }).then(function (r) {
        boton.disabled = false;
        if (r.error) { salida.className = 'msj err'; salida.textContent = 'No pudimos entrar: revisa el correo y la contraseña.'; }
      }, function () {
        boton.disabled = false;
        salida.className = 'msj err'; salida.textContent = 'Sin conexión con el servidor. Reintenta.';
      });
    };
  }

  // pantalla que abre el enlace del correo de recuperacion
  function vistaNuevaClave() {
    host.innerHTML = '<div class="utwi"><div class="panel" style="max-width:420px;margin:26px auto">' +
      '<h1>Contraseña nueva</h1><p class="dim" style="margin:6px 0 4px">Elige la clave con la que entrarás a la intranet.</p>' +
      '<form class="card" id="utwi-nueva" style="margin-top:14px">' +
      '<label class="lbl" for="utwi-clave1">Contraseña nueva</label><input id="utwi-clave1" type="password" autocomplete="new-password" minlength="8" required>' +
      '<label class="lbl" for="utwi-clave2">Repítela</label><input id="utwi-clave2" type="password" autocomplete="new-password" minlength="8" required>' +
      '<div style="margin-top:16px"><button class="btn" type="submit" id="utwi-cambiar">Guardar y entrar</button></div>' +
      '<p class="msj" id="utwi-nueva-msj" style="margin-top:12px"></p></form></div></div>';
    var c1 = document.getElementById('utwi-clave1'), c2 = document.getElementById('utwi-clave2');
    var boton = document.getElementById('utwi-cambiar'), salida = document.getElementById('utwi-nueva-msj');
    document.getElementById('utwi-nueva').onsubmit = function (ev) {
      ev.preventDefault();
      if (c1.value !== c2.value) { salida.className = 'msj err'; salida.textContent = 'Las dos contraseñas no coinciden.'; return; }
      boton.disabled = true; salida.className = 'msj'; salida.textContent = 'Guardando…';
      sb.auth.updateUser({ password: c1.value }).then(function (r) {
        boton.disabled = false;
        if (r.error) { salida.className = 'msj err'; salida.textContent = 'No se pudo guardar: ' + r.error.message; return; }
        S.recuperar = false;
        if (window.history && window.history.replaceState) window.history.replaceState(null, '', window.location.pathname);
        aviso('Contraseña actualizada.');
      });
    };
  }

  // ---------- Resumen ----------
  function vistaResumen() {
    var m = S.metricas || { total: 0, conCorreo: 0, conCelular: 0, bajas: 0, correos30: 0, compradores: 0, sociosAlDia: 0, morosos: 0, altas30: 0, bajas30: 0 };
    var movimientos = (S.eventos || []).map(function (e) {
      var c = e.contacto || {};
      var texto = e.a === 'baja' ? 'se dio de baja' : e.a === 'moroso' ? 'cayó en mora' : e.a === 'inactivo' ? 'quedó inactivo'
        : (!e.de || e.de === 'baja') ? 'se sumó al club' : 'volvió a estar al día';
      var clase = e.a === 'al_dia' ? 'ok' : e.a === 'baja' ? 'gris' : 'warn';
      return '<div class="dato"><span><b style="color:var(--tx)">' + esc(c.nombre || c.email || 'contacto') + '</b> ' + texto +
        ' <span class="mini">· ' + esc(e.canal) + (c.club_plan ? ' · ' + esc(c.club_plan) : '') + '</span></span>' +
        '<span class="pill ' + clase + '">' + fecha(e.fecha) + '</span></div>';
    }).join('') || '<p class="mini">Sin movimientos todavía: sincroniza para traer el club.</p>';
    var ultimas = S.campanas.slice(0, 5).map(function (c) {
      return '<tr><td><b>' + esc(c.nombre) + '</b><div class="mini">' + (c.canal === 'correo' ? 'Correo' : 'WhatsApp') + ' · ' + fecha(c.actualizado) + '</div></td>' +
        '<td>' + pillEstado(c.estado) + '</td><td class="dim">' + (c.enviados || 0) + ' enviados</td>' +
        '<td style="text-align:right"><button class="btn sec mini" data-campana="' + c.id + '">Abrir</button></td></tr>';
    }).join('') || '<tr><td class="dim">Todavía no has creado campañas.</td></tr>';

    return '<div class="cab"><h1>Resumen</h1><div class="sp">' +
      '<button class="btn sec" id="utwi-sync"' + (S.ocupado ? ' disabled' : '') + '>Sincronizar tienda</button>' +
      '<button class="btn" data-nueva="1">Nueva campaña</button></div></div>' +
      '<div class="grid g4">' +
      kpi(m.total, 'contactos en total') +
      kpi(m.sociosAlDia, 'socios del club al día') +
      kpi(m.morosos, 'socios morosos') +
      kpi(m.correos30, 'correos enviados en 30 días') +
      '</div>' +
      '<div class="grid g4" style="margin-top:12px">' +
      kpi(m.altas30, 'altas al club en 30 días') +
      kpi(m.bajas30, 'bajas del club en 30 días') +
      kpi(m.conCorreo, 'con correo (alcanzables)') +
      kpi(m.conCelular, 'con celular') +
      '</div>' +
      '<div class="grid g2" style="margin-top:12px">' +
      '<div class="card"><h3>Movimientos del club</h3>' + movimientos +
      '<p class="ayuda">Cada cambio de estado de un socio (alta, mora, baja) queda aquí. Se actualiza solo todos los días a las 6:30; "Sincronizar" lo trae al instante.</p></div>' +
      '<div class="card"><h3>Últimas campañas</h3><table class="tabla" style="margin-top:8px">' + ultimas + '</table></div>' +
      '</div><div class="grid g2" style="margin-top:12px">' +
      '<div class="card"><h3>Estado del canal</h3>' +
      '<div class="dato"><span>Compradores registrados</span><b>' + m.compradores + '</b></div>' +
      '<div class="dato"><span>Dados de baja</span><b>' + m.bajas + '</b></div>' +
      (S.cola ? '<div class="dato"><span>WhatsApp por salir</span><b>' + S.cola.pendientes + '</b></div>' +
        '<div class="dato"><span>WhatsApp enviados</span><b>' + S.cola.enviados + '</b></div>' : '') +
      '<p class="ayuda">El correo sale por Resend y el WhatsApp por el bot del servidor. Mientras no estén conectados, los correos fallan y los WhatsApp quedan en la cola.</p>' +
      '</div></div>';
  }

  function kpi(n, txt) { return '<div class="card kpi"><b>' + n + '</b><span>' + txt + '</span></div>'; }

  function pillClub(c) {
    if (!c.club_estado) return '<span class="mini">' + esc((c.origen || []).join(', ') || '—') + '</span>';
    var clase = c.club_estado === 'al_dia' ? 'ok' : c.club_estado === 'moroso' ? 'warn' : c.club_estado === 'baja' ? 'gris' : 'crim';
    return '<span class="pill ' + clase + '">' + ESTADO_CLUB[c.club_estado] + '</span>' +
      '<div class="mini">' + esc(c.club_plan || c.club_canal || '') + (c.club_monto ? ' · ' + plata(c.club_monto) : '') + '</div>';
  }

  function pillEstado(e) {
    var clase = e === 'enviada' ? 'ok' : e === 'enviando' ? 'crim' : e === 'programada' ? 'warn' : 'gris';
    return '<span class="pill ' + clase + '">' + e + '</span>';
  }

  // ---------- Contactos ----------
  function vistaContactos() {
    var sel = Object.keys(S.sel).filter(function (k) { return S.sel[k]; });
    var chips = function (campo, opciones) {
      return opciones.map(function (o) {
        return '<button class="chip' + (S[campo] === o[0] ? ' on' : '') + '" data-filtro="' + campo + '" data-valor="' + o[0] + '">' + o[1] + '</button>';
      }).join('');
    };

    var filas = S.contactos.map(function (c) {
      var dias = diasDesde(c.ultima_compra);
      return '<tr class="' + (S.sel[c.id] ? 'on' : '') + '" data-id="' + c.id + '">' +
        '<td><input type="checkbox"' + (S.sel[c.id] ? ' checked' : '') + ' data-marca="' + c.id + '" aria-label="Seleccionar"></td>' +
        '<td><b>' + esc(c.nombre || '(sin nombre)') + '</b>' +
        (c.baja ? ' <span class="pill warn">baja' + (c.baja_motivo === 'enlace' ? ' (pidió salir)' : c.baja_motivo === 'queja' ? ' (marcó spam)' : '') + '</span>' : '') +
        (c.correo_invalido ? ' <span class="pill warn">correo rebota</span>' : '') +
        '<div class="mini">' + esc([c.email, c.celular].filter(Boolean).join(' · ') || 'sin correo ni celular') + '</div></td>' +
        '<td>' + pillClub(c) + '</td>' +
        '<td>' + ((c.etiquetas || []).map(function (e) { return tag(e); }).join('') || '<span class="mini">—</span>') + '</td>' +
        '<td class="dim">' + (c.n_pedidos ? c.n_pedidos + ' · ' + plata(c.total_gastado) : '—') + '</td>' +
        '<td class="dim">' + (dias == null ? '—' : dias + ' días') + '</td>' +
        '<td style="text-align:right"><button class="btn sec mini" data-ficha="' + c.id + '">Ver</button></td></tr>';
    }).join('') || '<tr><td colspan="7" class="dim" style="padding:18px">Sin contactos con estos filtros.</td></tr>';

    var opcionesEtiqueta = S.etiquetas.map(function (e) {
      return '<option value="' + esc(e.nombre) + '">' + esc(e.nombre) + ' (' + e.n + ')</option>';
    }).join('');

    return '<div class="cab"><h1>Contactos</h1><div class="sp">' +
      '<button class="btn sec" id="utwi-importar">Importar CSV</button>' +
      '<button class="btn sec" id="utwi-exportar">Exportar</button>' +
      '<button class="btn sec" id="utwi-sync"' + (S.ocupado ? ' disabled' : '') + '>Sincronizar tienda</button>' +
      '<button class="btn sec" id="utwi-limpiar" title="Fichas importadas con el teléfono y la ciudad pegados al nombre"' + (S.ocupado ? ' disabled' : '') + '>🧹 Limpiar nombres importados</button>' +
      '<button class="btn" id="utwi-campana-sel"' + (sel.length ? '' : ' disabled') + '>Escribir a ' + sel.length + '</button>' +
      '</div></div>' +

      (S.importar ? panelImportar() : '') +

      /* acciones sobre lo seleccionado: etiquetar es lo que más se usa */
      (sel.length ? '<div class="acciones"><b>' + sel.length + ' seleccionados</b>' +
        '<select id="utwi-poner-etiqueta"><option value="">Poner etiqueta…</option>' + opcionesEtiqueta +
        '<option value="__nueva__">+ Etiqueta nueva…</option></select>' +
        '<select id="utwi-quitar-etiqueta"><option value="">Quitar etiqueta…</option>' + opcionesEtiqueta + '</select>' +
        '<button class="btn sec mini" id="utwi-limpiar-sel">Quitar selección</button></div>' : '') +

      '<div class="card" style="margin-bottom:12px">' +
      '<div class="grid g2"><input id="utwi-buscar" placeholder="Buscar por nombre, correo o celular" value="' + esc(S.q) + '">' +
      '<div style="display:flex;gap:8px">' +
      '<select id="utwi-segmento" style="flex:1"><option value="">Segmentos guardados…</option>' +
      S.segmentos.map(function (s) { return '<option value="' + s.id + '">' + esc(s.nombre) + '</option>'; }).join('') + '</select>' +
      '<button class="btn sec" id="utwi-guardar-segmento">Guardar filtro</button></div></div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">' +
      chips('origen', [['', 'Todos'], ['app', 'Socios'], ['jumpseller', 'Tienda'], ['manual', 'A mano']]) +
      '<span style="width:12px"></span>' +
      chips('compras', [['', 'Compren o no'], ['con', 'Con compras'], ['sin', 'Sin compras'], ['dormidos', 'Dormidos 90 días']]) +
      '<span style="width:12px"></span>' +
      chips('club', [['', 'Club: todos'], ['al_dia', 'Al día'], ['moroso', 'Morosos'], ['inactivo', 'Inactivos'], ['baja', 'Ex socios'], ['nosocio', 'No socios']]) +
      '<div style="flex-basis:100%;height:0"></div>' +
      chips('estado', [['', 'Activos'], ['baja', '🚫 Dados de baja'], ['invalido', '📭 Correo que rebota']]) +
      '<select id="utwi-filtro-etiqueta" style="width:auto;min-width:170px;margin-left:8px">' +
      '<option value="">Toda etiqueta</option>' +
      S.etiquetas.map(function (e) {
        return '<option value="' + esc(e.nombre) + '"' + (S.etiqueta === e.nombre ? ' selected' : '') + '>' + esc(e.nombre) + ' (' + e.n + ')</option>';
      }).join('') + '</select>' +
      '<select id="utwi-filtro-excluir" title="Deja fuera a quienes tengan esta etiqueta" style="width:auto;min-width:170px;margin-left:8px">' +
      '<option value="">Sin excluir</option>' +
      S.etiquetas.map(function (e) {
        return '<option value="' + esc(e.nombre) + '"' + (S.excluir === e.nombre ? ' selected' : '') + '>Excluir: ' + esc(e.nombre) + ' (' + e.n + ')</option>';
      }).join('') + '</select>' +
      '</div></div>' +

      '<div class="scroll"><table class="tabla">' +
      '<thead><tr><th><input type="checkbox" id="utwi-todos" aria-label="Marcar todos"></th><th>Contacto</th><th>Club</th><th>Etiquetas</th><th>Compras</th><th>Última</th><th></th></tr></thead>' +
      '<tbody>' + filas + '</tbody></table></div>' +
      '<p class="ayuda">' + S.contactos.length + ' contactos con estos filtros' + (sel.length ? ' · ' + sel.length + ' seleccionados' : '') + '. Guarda el filtro como segmento para reusarlo en una campaña.</p>';
  }

  function panelImportar() {
    var imp = S.importar;
    var cab = imp.cabeceras.map(function (h, i) {
      var mp = imp.mapa;
      var papel = mp.nombre === i ? 'nombre' : mp.email === i ? 'correo' : mp.celular === i ? 'celular' : mp.etiquetas === i ? 'etiquetas'
        : mp.rut === i ? 'rut' : mp.comuna === i ? 'comuna' : mp.sub === i ? 'suscripción' : mp.estatus === i ? 'estado'
        : mp.plan === i ? 'plan' : mp.monto === i ? 'monto' : mp.ultima === i ? 'último cobro' : mp.canal === i ? 'canal' : mp.fecha === i ? 'fecha' : '';
      return '<th>' + esc(h) + (papel ? '<div class="pill crim" style="margin-top:3px">' + papel + '</div>' : '') + '</th>';
    }).join('');
    var muestra = imp.filas.slice(0, 3).map(function (f) {
      return '<tr>' + f.map(function (v) { return '<td class="dim">' + esc(v) + '</td>'; }).join('') + '</tr>';
    }).join('');
    return '<div class="card" style="margin-bottom:12px;border-color:var(--crim)">' +
      '<div class="cab" style="margin-bottom:8px"><h3>Importar ' + imp.filas.length + ' filas' +
      (imp.mapa.tipo === 'payku' ? ' · export de Payku (suscripciones del club)' : imp.mapa.tipo === 'pat' ? ' · cartola Transbank (socios PAT por RUT)' : '') + '</h3><div class="sp">' +
      '<button class="btn sec mini" id="utwi-cancelar-import">Cancelar</button>' +
      '<button class="btn mini" id="utwi-confirmar-import"' + (S.ocupado ? ' disabled' : '') + '>' +
      (S.ocupado ? 'Importando ' + S.progreso : 'Importar') + '</button></div></div>' +
      '<div class="scroll" style="max-height:180px"><table class="tabla"><thead><tr>' + cab + '</tr></thead><tbody>' + muestra + '</tbody></table></div>' +
      '<p class="ayuda">Reconocemos las columnas por su nombre. Las filas sin correo ni celular válido se saltan; los repetidos se fusionan con el contacto que ya existe.</p></div>';
  }

  function panelResultados() {
    var c = S.resultados, m = (S.metricasCampana || {})[c.id] || {};
    var r = evaluarCampana(m);
    var color = r.nivel === 'buena' ? 'ok' : r.nivel === 'floja' ? 'warn' : r.nivel === 'normal' ? 'crim' : 'gris';
    // promedio de las demas campanas con datos, para comparar
    var otras = Object.keys(S.metricasCampana || {}).filter(function (k) { return String(k) !== String(c.id); })
      .map(function (k) { return evaluarCampana(S.metricasCampana[k]); }).filter(function (x) { return x.nivel !== 'sin datos'; });
    var prom = function (k) { return otras.length ? Math.round(otras.reduce(function (a, x) { return a + x[k]; }, 0) / otras.length * 10) / 10 : null; };
    var barra = function (titulo, clave, valor, n, ref, malo) {
      var ancho = Math.max(2, Math.min(100, valor));
      var tono = malo ? (valor > ref ? 'warn' : 'ok') : (valor >= ref ? 'ok' : valor >= ref / 2 ? 'crim' : 'gris');
      var p = prom(clave);
      return '<div class="metrica"><div class="cab" style="margin:0"><span>' + titulo + ' <span class="mini">(' + n + ')</span></span><b>' + valor + ' %</b></div>' +
        '<div class="pista"><div class="relleno ' + tono + '" style="width:' + ancho + '%"></div></div>' +
        '<div class="mini">' + (malo ? 'bien si es menor a ' : 'referencia: ') + ref + ' %' + (p != null ? ' · tus otras campañas: ' + p + ' %' : '') + '</div></div>';
    };
    return '<div class="velo" id="utwi-velo-res"></div><div class="ficha">' +
      '<div class="cab"><h1>Resultados</h1><div class="sp"><button class="btn sec mini" id="utwi-cerrar-res">Cerrar</button></div></div>' +
      '<p class="dim" style="margin:4px 0 14px"><b>' + esc(c.nombre) + '</b> · ' + esc(c.asunto || '') + '<br>enviada ' + fecha(c.enviada_at || c.actualizado) + ' · ' + r.enviados + ' correos</p>' +
      '<div class="card veredicto ' + color + '"><div class="mini">Veredicto</div><h2 style="margin:2px 0 6px;text-transform:capitalize">' + r.nivel + '</h2><p style="margin:0">' + r.motivo + '</p></div>' +
      barra('Entrega', 'entrega', r.entrega, (r.entregados || 0) + ' de ' + r.enviados, 95) +
      barra('Apertura', 'apertura', r.apertura, (m.abiertos || 0) + ' abrieron', 20) +
      barra('Clics', 'clic', r.clic, (m.clics || 0) + ' hicieron clic', 2) +
      barra('Rebotes', 'rebote', r.rebote, (m.rebotados || 0), 2, true) +
      barra('Bajas', 'baja', r.baja, (m.bajas || 0), 0.5, true) +
      '<p class="ayuda" style="margin-top:14px">Las aperturas se inflan (Apple Mail y Gmail "abren" solos); los clics son el dato fiable. Los avisos de Resend llegan durante horas después del envío: vuelve a mirar mañana.</p>' +
      '</div>';
  }

  function fichaContacto() {
    var c = S.ficha;
    var mensajes = (c.mensajes || []).map(function (m) {
      var icono = m.canal === 'correo' ? '✉️ ' : m.canal === 'whatsapp' ? '💬 ' : '🍷 ';
      return '<div class="dato"><span>' + icono + esc((m.titulo || '').slice(0, 42)) + '</span><b class="mini">' + fecha(m.creado) + (m.canal === 'club' ? '' : ' · ' + esc(m.estado)) + pillsCorreo(m) + '</b></div>';
    }).join('') || '<p class="mini">Todavía no le hemos escrito.</p>';

    return '<div class="velo" id="utwi-velo"></div><div class="ficha">' +
      '<div class="cab"><h1>' + esc(c.nombre || '(sin nombre)') + '</h1><div class="sp">' +
      '<button class="btn sec mini" id="utwi-cerrar-ficha">Cerrar</button></div></div>' +
      '<label class="lbl">Nombre</label><input id="utwi-f-nombre" value="' + esc(c.nombre) + '">' +
      '<label class="lbl">Correo</label><input id="utwi-f-email" value="' + esc(c.email || '') + '" inputmode="email">' +
      '<label class="lbl">Celular</label><input id="utwi-f-celular" value="' + esc(c.celular || '') + '" inputmode="tel">' +
      '<div class="grid g2"><div><label class="lbl">RUT</label><input id="utwi-f-rut" value="' + esc(c.rut || '') + '" placeholder="12345678-9"></div>' +
      '<div><label class="lbl">Comuna</label><input id="utwi-f-comuna" value="' + esc(c.comuna || '') + '"></div></div>' +
      '<label class="lbl">Etiquetas</label><div>' +
      ((c.etiquetas || []).map(function (e) { return tag(e, '<button data-quita-etiqueta="' + esc(e) + '" aria-label="Quitar">×</button>'); }).join('') || '<span class="mini">Sin etiquetas</span>') +
      '</div><div style="display:flex;gap:8px;margin-top:8px"><input id="utwi-f-etiqueta" list="utwi-lista-etiquetas" placeholder="club, mayorista, vip…" style="flex:1">' +
      '<datalist id="utwi-lista-etiquetas">' + S.etiquetas.map(function (e) { return '<option value="' + esc(e.nombre) + '">'; }).join('') + '</datalist>' +
      '<button class="btn sec mini" id="utwi-add-etiqueta">Agregar</button></div>' +
      '<label class="lbl">Notas internas</label><textarea id="utwi-f-notas" style="min-height:90px">' + esc(c.notas || '') + '</textarea>' +
      '<div style="display:flex;gap:8px;margin-top:12px">' +
      '<button class="btn" id="utwi-f-guardar">Guardar</button>' +
      '<button class="btn sec" id="utwi-f-baja">' + (c.baja ? 'Reactivar' : 'Dar de baja') + '</button>' +
      '<button class="btn sec" id="utwi-f-escribir">Escribirle</button></div>' +
      (c.club_estado ? '<h3 style="margin-top:20px">Club</h3>' +
        '<div class="dato"><span>Estado</span><b>' + pillClub(c).split('<div')[0] + '</b></div>' +
        '<div class="dato"><span>Plan</span><b>' + esc(c.club_plan || '—') + (c.club_monto ? ' · ' + plata(c.club_monto) : '') + '</b></div>' +
        '<div class="dato"><span>Canal de cobro</span><b>' + esc(c.club_canal || '—') + '</b></div>' +
        '<div class="dato"><span>Socio desde</span><b>' + (fecha(c.club_alta) || '—') + '</b></div>' +
        '<div class="dato"><span>Último cobro</span><b>' + (fecha(c.club_ultimo_pago) || '—') + '</b></div>' +
        (c.club_baja ? '<div class="dato"><span>Baja</span><b>' + fecha(c.club_baja) + '</b></div>' : '') +
        ((c.membresias || []).length > 1 ? '<p class="mini" style="margin-top:6px">Tiene ' + c.membresias.length + ' suscripciones registradas: ' +
          c.membresias.map(function (m) { return esc(m.canal) + ' (' + ESTADO_CLUB[m.estado] + ')'; }).join(', ') + '</p>' : '')
        : '') +
      '<h3 style="margin-top:20px">Compras</h3>' +
      '<div class="dato"><span>Pedidos</span><b>' + (c.n_pedidos || 0) + '</b></div>' +
      '<div class="dato"><span>Total gastado</span><b>' + (plata(c.total_gastado) || '$0') + '</b></div>' +
      '<div class="dato"><span>Última compra</span><b>' + (fecha(c.ultima_compra) || '—') + '</b></div>' +
      '<div class="dato"><span>Origen</span><b>' + (c.origen || []).join(', ') + '</b></div>' +
      '<h3 style="margin-top:20px">Mensajes</h3>' + mensajes +
      '</div>';
  }

  // ---------- Etiquetas ----------
  function vistaEtiquetas() {
    var filas = S.etiquetas.map(function (e) {
      var opciones = COLORES.map(function (c) {
        return '<option value="' + c + '"' + (e.color === c ? ' selected' : '') + '>' + c + '</option>';
      }).join('');
      return '<tr><td>' + tag(e.nombre) + '</td>' +
        '<td><select data-color="' + esc(e.nombre) + '" style="width:auto">' + opciones + '</select></td>' +
        '<td><b>' + e.n + '</b> <span class="dim">contacto(s)</span></td>' +
        '<td style="text-align:right">' +
        '<button class="btn sec mini" data-ver-etiqueta="' + esc(e.nombre) + '">Ver contactos</button> ' +
        '<button class="btn sec mini" data-escribir-etiqueta="' + esc(e.nombre) + '"' + (e.n ? '' : ' disabled') + '>Escribirles</button> ' +
        '<button class="btn sec mini" data-renombrar="' + esc(e.nombre) + '">Renombrar</button> ' +
        '<button class="btn sec mini" data-borrar-etiqueta="' + esc(e.nombre) + '" data-n="' + e.n + '">Eliminar</button></td></tr>';
    }).join('') || '<tr><td colspan="4" class="dim" style="padding:18px">Sin etiquetas todavía. Crea la primera aquí abajo.</td></tr>';

    var sinUsar = S.etiquetas.filter(function (e) { return !e.n; }).length;

    return '<div class="cab"><h1>Etiquetas</h1><div class="sp">' +
      '<button class="btn sec" data-vista="contactos">Ir a contactos</button></div></div>' +
      '<div class="scroll"><table class="tabla">' +
      '<thead><tr><th>Etiqueta</th><th>Color</th><th>Uso</th><th></th></tr></thead>' +
      '<tbody>' + filas + '</tbody></table></div>' +
      '<p class="ayuda">Renombrar cambia la etiqueta en todos los contactos de una vez. Eliminar se la quita a todos, pero no borra ningún contacto.' +
      (sinUsar ? ' Hay ' + sinUsar + ' etiqueta(s) sin usar.' : '') + '</p>' +

      '<div class="card" style="margin-top:14px;max-width:520px"><h3>Nueva etiqueta</h3>' +
      '<div style="display:flex;gap:8px;margin-top:10px">' +
      '<input id="utwi-nueva-etiqueta" placeholder="club, mayorista, horeca, vip…" style="flex:1">' +
      '<select id="utwi-nuevo-color" style="width:auto">' + COLORES.map(function (c) { return '<option value="' + c + '">' + c + '</option>'; }).join('') + '</select>' +
      '<button class="btn" id="utwi-crear-etiqueta">Crear</button></div>' +
      '<p class="ayuda">También puedes crear etiquetas sobre la marcha: selecciona contactos y usa "Poner etiqueta → + Etiqueta nueva".</p></div>';
  }

  // ---------- Panel de destinatarios ----------
  function panelDestinatarios() {
    var pk = S.picker, set = elegidosSet(), todos = pk.todos || [];
    var n = Object.keys(set).length;
    var q = (pk.q || '').toLowerCase().trim();

    // grupos por etiqueta y por estado del club, con sus ids
    var porEtiqueta = {}, porClub = {};
    todos.forEach(function (c) {
      (c.etiquetas || []).forEach(function (e) { (porEtiqueta[e] = porEtiqueta[e] || []).push(c.id); });
      if (c.club_estado) (porClub[c.club_estado] = porClub[c.club_estado] || []).push(c.id);
    });
    var fila = function (clave, nombre, ids, etiqueta) {
      var todosIn = ids.every(function (id) { return set[id]; });
      var algunos = !todosIn && ids.some(function (id) { return set[id]; });
      return '<div class="grupo"><input type="checkbox" data-grupo="' + clave + '"' + (todosIn ? ' checked' : '') + ' aria-label="' + esc(nombre) + '">' +
        (etiqueta ? tag(nombre) : '<b>' + esc(nombre) + '</b>') + '<span class="n">' + ids.length + (algunos ? ' · algunos' : '') + '</span></div>';
    };
    var grupos = Object.keys(porEtiqueta).sort().map(function (e) { return fila('etiqueta:' + e, e, porEtiqueta[e], true); }).join('') ||
      '<p class="mini">Sin etiquetas todavía.</p>';
    var club = ['al_dia', 'moroso', 'inactivo', 'baja'].filter(function (k) { return porClub[k]; })
      .map(function (k) { return fila('club:' + k, ESTADO_CLUB[k], porClub[k]); }).join('') || '<p class="mini">Sin socios del club sincronizados.</p>';

    var visibles = todos.filter(function (c) {
      return !q || (c.nombre || '').toLowerCase().indexOf(q) !== -1 || (c.email || '').toLowerCase().indexOf(q) !== -1 || (c.celular || '').indexOf(q) !== -1;
    });
    var lista = visibles.slice(0, 200).map(function (c) {
      var sinCanal = S.campana.canal === 'correo' ? !c.email : !fonoWhatsApp(c.celular);
      return '<div class="grupo"><input type="checkbox" data-pk-id="' + c.id + '"' + (set[c.id] ? ' checked' : '') + ' aria-label="' + esc(c.nombre) + '">' +
        '<div style="flex:1;min-width:0"><div>' + esc(c.nombre || '(sin nombre)') + (c.club_estado ? ' <span class="mini">· ' + ESTADO_CLUB[c.club_estado] + '</span>' : '') + '</div>' +
        '<div class="mini">' + esc([c.email, c.celular].filter(Boolean).join(' · ')) + (sinCanal ? ' · <span class="err">sin ' + (S.campana.canal === 'correo' ? 'correo' : 'celular') + '</span>' : '') + '</div></div>' +
        ((c.etiquetas || []).slice(0, 2).map(function (e) { return tag(e); }).join('')) + '</div>';
    }).join('') + (visibles.length > 200 ? '<p class="mini">…y ' + (visibles.length - 200) + ' más: afina la búsqueda.</p>' : '');

    return '<div class="velo" id="utwi-velo-pk"></div><div class="ficha ancha">' +
      '<div class="cab"><h1>Destinatarios · ' + n + '</h1><div class="sp"><button class="btn mini" id="utwi-pk-listo">Listo</button></div></div>' +
      (pk.cargando ? '<p class="dim">Cargando contactos…</p>' :
      '<h3>Por etiqueta</h3><p class="mini" style="margin:2px 0 6px">Marca una etiqueta para agregar a todos los que la tienen.</p>' + grupos +
      '<h3 style="margin-top:18px">Por estado en el club</h3>' + club +
      '<h3 style="margin-top:18px">Uno por uno</h3>' +
      '<input id="utwi-pk-buscar" placeholder="Buscar por nombre, correo o celular" value="' + esc(pk.q || '') + '" style="margin:8px 0 4px">' +
      '<div class="row" style="margin:6px 0"><button class="btn sec mini" id="utwi-pk-visibles">Marcar los ' + Math.min(visibles.length, 200) + ' visibles</button>' +
      '<button class="btn sec mini" id="utwi-pk-limpiar">Quitar todos</button></div>' + lista) +
      '<div class="pie"><b>' + n + ' elegidos</b><span class="dim">' + (S.campana.canal === 'correo' ? 'reciben los que tienen correo' : 'reciben los que tienen celular') + '</span>' +
      '<button class="btn" id="utwi-pk-listo2" style="margin-left:auto">Listo</button></div></div>';
  }

  // ---------- Campañas ----------
  function vistaCampanas() {
    var filas = S.campanas.map(function (c) {
      return '<tr><td><b>' + esc(c.nombre) + '</b><div class="mini">' + esc(c.asunto || (c.canal === 'whatsapp' ? 'WhatsApp' : 'sin asunto')) + '</div></td>' +
        '<td>' + (c.canal === 'correo' ? '✉️ Correo' : '💬 WhatsApp') + '</td>' +
        '<td>' + pillEstado(c.estado) + '</td>' +
        '<td class="dim">' + (c.estado === 'enviada' ? c.enviados + ' enviados' + (c.fallidos ? ' · ' + c.fallidos + ' fallidos' : '') + resumenMetricas(c)
          : c.estado === 'programada' ? '⏰ ' + esc(fechaHora(c.programada_para))
          : c.estado === 'enviando' ? 'enviando… ' + (c.enviados || 0) + ' listos' : '—') + '</td>' +
        '<td class="dim">' + fecha(c.actualizado) + '</td>' +
        '<td style="text-align:right">' + (c.estado === 'enviada' && c.canal === 'correo' ? '<button class="btn mini" data-resultados="' + c.id + '">Resultados</button> ' : '') +
        '<button class="btn sec mini" data-campana="' + c.id + '">Abrir</button> ' +
        '<button class="btn sec mini" data-duplicar="' + c.id + '">Duplicar</button></td></tr>';
    }).join('') || '<tr><td colspan="6" class="dim" style="padding:18px">Todavía no hay campañas. Crea la primera desde una plantilla.</td></tr>';

    return '<div class="cab"><h1>Campañas</h1><div class="sp"><button class="btn" data-nueva="1">Nueva campaña</button></div></div>' +
      '<div class="scroll"><table class="tabla"><thead><tr><th>Campaña</th><th>Canal</th><th>Estado</th><th>Resultado</th><th>Modificada</th><th></th></tr></thead>' +
      '<tbody>' + filas + '</tbody></table></div>' +
      '<h3 style="margin:18px 0 10px">Empezar desde un diseño</h3>' +
      '<div class="grid g4">' + GALERIA.map(function (g, i) {
        return '<div class="card"><h3>' + esc(g.nombre) + '</h3><p class="mini" style="margin:6px 0 12px">' + esc(g.asunto) + '</p>' +
          '<button class="btn sec mini" data-galeria="' + i + '">Usar este</button></div>';
      }).join('') + '</div>';
  }

  function vistaEditor() {
    var c = S.campana, esCorreo = c.canal === 'correo';
    var opcionesSeg = S.segmentos.map(function (s) {
      return '<option value="' + s.id + '"' + (String(c.segmento_id) === String(s.id) ? ' selected' : '') + '>' + esc(s.nombre) + '</option>';
    }).join('');
    var nSel = (c.destinatarios || []).length;
    if (nSel) completarNombres(c.destinatarios);

    var adjuntos = S.adjuntos.map(function (a, i) {
      return '<span class="tag">📎 ' + esc(a.nombre) + ' · ' + Math.round(a.bytes / 1024) + ' KB<button data-quita="' + i + '" aria-label="Quitar">×</button></span>';
    }).join('');

    return '<div class="cab"><h1>' + (c.id ? 'Editar campaña' : 'Nueva campaña') + '</h1><div class="sp">' +
      '<button class="btn sec" data-vista="campanas">Volver</button>' +
      '<button class="btn sec" id="utwi-guardar-campana">Guardar borrador</button>' +
      (esCorreo ? '<button class="btn sec" id="utwi-prueba">Enviar prueba a mí</button>'
                : '<button class="btn sec" id="utwi-prueba-wa" title="Mayús+clic para cambiar el número de prueba"' + (S.ocupado || !c.cuerpo.trim() ? ' disabled' : '') + '>Enviar WhatsApp de prueba</button>') +
      (c.estado === 'programada'
        ? '<button class="btn sec" id="utwi-desprogramar">Cancelar programación</button>'
        : '<button class="btn sec" id="utwi-programar"' + (S.ocupado || !(c.html || c.cuerpo.trim()) || (esCorreo && !(c.asunto || '').trim()) ? ' disabled' : '') + '>⏰ Programar</button>' +
          '<button class="btn' + (S.confirmar ? ' peligro' : '') + '" id="utwi-enviar"' +
          (S.ocupado || !(c.html || c.cuerpo.trim()) || (esCorreo && !(c.asunto || '').trim()) ? ' disabled' : '') + '>' +
          (S.ocupado ? 'Enviando ' + S.progreso : S.confirmar ? 'Confirmar envío' : esCorreo ? 'Enviar campaña' : 'Encolar WhatsApp') +
          '</button>') +
      '</div></div>' +
      (c.estado === 'programada'
        ? '<p class="msj" style="margin:0 0 12px">⏰ Programada para el <b>' + esc(fechaHora(c.programada_para)) + '</b>. Los mensajes ya están personalizados y en cola; para cambiar algo, cancela la programación y vuelve a programar.</p>'
        : S.programar !== null
        ? '<div class="card" style="margin:0 0 12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><label class="lbl" for="utwi-fecha" style="margin:0">Enviar el</label>' +
          '<input type="datetime-local" id="utwi-fecha" value="' + esc(S.programar) + '" min="' + esc(fechaLocal(new Date())) + '">' +
          '<button class="btn" id="utwi-programar-ok">Programar envío</button><button class="btn sec" id="utwi-programar-no">Cancelar</button>' +
          '<span class="dim" style="font-size:12.5px">Hora de Chile (la del computador). ' + (esCorreo ? 'Los correos salen de a 40 por minuto.' : 'Los WhatsApp entran a la cola del bot a esa hora.') + '</span></div>'
        : '') +

      '<div class="grid g2">' +
      /* --- columna de edición --- */
      '<div class="card">' +
      '<div class="grid g2"><div><label class="lbl" for="utwi-nombre">Nombre interno</label>' +
      '<input id="utwi-nombre" value="' + esc(c.nombre) + '" placeholder="Novedades septiembre"></div>' +
      '<div><label class="lbl">Canal</label><div style="display:flex;gap:6px">' +
      '<button class="chip' + (esCorreo ? ' on' : '') + '" data-canal="correo">Correo</button>' +
      '<button class="chip' + (!esCorreo ? ' on' : '') + '" data-canal="whatsapp">WhatsApp</button></div></div></div>' +

      '<label class="lbl">Destinatarios</label>' +
      '<div class="row"><button class="btn sec" id="utwi-elegir">Elegir destinatarios</button>' +
      '<span class="dim">' + (c.segmento_id
        ? 'segmento guardado: <b>' + esc((S.segmentos.filter(function (x) { return String(x.id) === String(c.segmento_id); })[0] || {}).nombre || '') + '</b>'
        : nSel ? '<b>' + nSel + '</b> contacto(s) elegidos a mano' : 'nadie todavía') + '</span></div>' +
      (nSel && !c.segmento_id ? '<div style="margin-top:6px">' + c.destinatarios.map(function (id) {
        return '<span class="tag">' + esc(S.nombres[id] || '…') + '<button data-quita-dest="' + id + '" aria-label="Quitar">×</button></span>';
      }).join('') + '</div>' : '') +
      (S.segmentos.length ? '<select id="utwi-destinatarios" style="margin-top:8px"><option value="">…o usar un segmento guardado</option>' + opcionesSeg + '</select>' : '') +

      (esCorreo ? '<label class="lbl" for="utwi-asunto">Asunto</label>' +
        '<input id="utwi-asunto" value="' + esc(c.asunto || '') + '" placeholder="Lo nuevo en Up to Wine, {nombre}">' : '') +

      (esCorreo && c.html ? editorHtmlMarkup('utwi-editor-html') : '<label class="lbl" for="utwi-cuerpo">Mensaje</label>' +
      (esCorreo ? '<div class="barra">' +
        '<button data-marca="titulo">Título</button><button data-marca="negrita">Negrita</button>' +
        '<button data-marca="lista">Lista</button><button data-marca="enlace">Enlace</button>' +
        '<button data-marca="boton">Botón</button><button data-marca="imagen">Imagen</button>' +
        '<button data-marca="separador">Separador</button><button data-marca="nombre">{nombre}</button></div>' : '') +
      barraEmojis() +
      '<textarea id="utwi-cuerpo" placeholder="' + (esCorreo ? 'Escribe el correo…' : 'Mensaje corto, como lo escribirías tú por WhatsApp.') + '">' + esc(c.cuerpo) + '</textarea>' +
      '<p class="ayuda">Variables: <code>{nombre}</code> <code>{comuna}</code> <code>{email}</code> <code>{celular}</code> <code>{plan}</code> <code>{mes}</code>' +
      (esCorreo ? ' · Formato: <code>## Título</code> <code>**negrita**</code> <code>- lista</code> <code>[texto](url)</code> <code>[[Botón|url]]</code> <code>![foto](url)</code>' : ' · Por WhatsApp el título va en *negrita*, las listas con viñeta y el botón como enlace: la vista previa muestra cómo queda. Un enlace en su propia línea sale con la tarjeta de la página (imagen y título). Con PDF o foto adjunta, el texto sale como leyenda.') + '</p>') +

      (esCorreo ? '<label class="lbl">Adjuntos (PDF o imagen, hasta ' + MAX_ADJUNTOS + ')</label>' +
        '<input type="file" id="utwi-archivo" accept="application/pdf,image/*" multiple>'
        : '<label class="lbl">Adjunto (uno): PDF como documento, o JPG/PNG como foto; el mensaje va de leyenda</label>' +
        '<input type="file" id="utwi-archivo" accept="application/pdf,image/jpeg,image/png">') +
      (adjuntos ? '<div style="margin-top:8px">' + adjuntos + '</div>' : '') +

      '<div style="display:flex;gap:8px;margin-top:14px">' +
      '<button class="btn sec mini" id="utwi-guardar-plantilla">' + (c.plantilla_id ? 'Guardar cambios en la plantilla' : 'Guardar como plantilla') + '</button>' +
      '<select id="utwi-usar-plantilla" style="flex:1"><option value="">Cargar una plantilla…</option>' +
      S.plantillas.filter(function (p) { return p.canal === c.canal; })
        .map(function (p) { return '<option value="' + p.id + '">' + esc(p.nombre) + '</option>'; }).join('') +
      '</select></div>' +
      (S.confirmar ? '<p class="msj err" style="margin-top:12px">Vas a enviar de verdad. Toca "Confirmar envío" otra vez para hacerlo, o cambia de pestaña para cancelar.</p>' : '') +
      '</div>' +

      /* --- columna de previa --- */
      '<div class="card"><div class="cab" style="margin-bottom:8px"><h3>Vista previa</h3><div class="sp">' +
      '<button class="chip' + (S.previa === 'escritorio' ? ' on' : '') + '" data-previa="escritorio">Escritorio</button>' +
      '<button class="chip' + (S.previa === 'movil' ? ' on' : '') + '" data-previa="movil">Móvil</button></div></div>' +
      '<iframe class="previa' + (S.previa === 'movil' ? ' movil' : '') + '" id="utwi-previa" title="Vista previa"></iframe>' +
      '<p class="ayuda" id="utwi-resumen-envio">Calculando destinatarios…</p>' +
      '</div></div>';
  }

  function editorHtmlMarkup(id) {
    return '<label class="lbl">Mensaje · diseño HTML: haz clic sobre cualquier texto y edítalo ahí mismo</label>' +
      barraEmojis() +
      '<iframe class="previa editor" id="' + id + '" title="Editor del diseño"></iframe>' +
      '<p class="ayuda">Lo que va entre <code>[corchetes]</code> se reemplaza antes de enviar. Variables: <code>{{nombre}}</code> <code>{{plan}}</code> <code>{{mes}}</code>. ' +
      'El diseño se envía tal cual se ve aquí.' + (id === 'utwi-editor-html' ? ' <button class="btn sec mini" id="utwi-quitar-html" type="button">Volver al texto simple</button>' : '') + '</p>';
  }
  // El diseno se edita dentro de un iframe en designMode: el texto cambia, el HTML queda intacto.
  function montarEditorHtml(id, obj) {
    var marco = document.getElementById(id);
    if (!marco || !obj || !obj.html || marco.getAttribute('data-montado')) return;
    marco.setAttribute('data-montado', '1');
    marco.srcdoc = obj.html;
    marco.onload = function () {
      var doc = marco.contentDocument; if (!doc) return;
      doc.designMode = 'on';
      var t;
      var guardar = function () {
        obj.html = '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
        if (obj === S.campana) { clearTimeout(t); t = setTimeout(refrescarPrevia, 500); }
      };
      doc.addEventListener('input', guardar);
      doc.addEventListener('keyup', guardar);
    };
  }

  function refrescarPrevia() {
    var marco = document.getElementById('utwi-previa');
    if (!marco || !S.campana) return;
    var quien = { nombre: 'María Soledad Rojas', email: 'cliente@ejemplo.cl', celular: '56912345678', comuna: 'Providencia' };
    if (S.campana.canal === 'correo') {
      marco.srcdoc = S.campana.html ? correoHtmlDisenado(S.campana.html, quien)
        : correoHtml(S.campana.cuerpo || '_Escribe el mensaje y aquí lo verás tal cual le llega._', quien);
    } else {
      var texto = esc(textoWhatsApp(personalizar(S.campana.cuerpo || 'Escribe el mensaje…', quien)))
        .replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/_([^_\n]+)_/g, '<i>$1</i>').replace(/\n/g, '<br>');
      var doc = S.adjuntos[0]
        ? '<div style="display:flex;align-items:center;gap:10px;margin:-3px -5px 8px;padding:10px 12px;border-radius:9px;background:rgba(0,0,0,.18)">' +
          '<span style="font-size:26px">' + (/^image\//.test(S.adjuntos[0].tipo || '') ? '🖼️' : '📄') + '</span><div><div style="font-weight:600;font-size:14px">' + esc(S.adjuntos[0].nombre) + '</div>' +
          '<div style="font-size:11.5px;opacity:.7">' + Math.round(S.adjuntos[0].bytes / 1024) + ' KB · ' + (/^image\//.test(S.adjuntos[0].tipo || '') ? 'Foto' : 'PDF') + '</div></div></div>'
        : '';
      marco.srcdoc = '<!doctype html><html lang="es"><head><meta charset="utf-8"></head>' +
        '<body style="margin:0;background:#0b141a;font-family:Helvetica,Arial,sans-serif;padding:18px">' +
        '<div style="max-width:420px;margin:0 auto"><div style="background:#005c4b;color:#fff;border-radius:12px 12px 4px 12px;padding:11px 13px;font-size:15px;line-height:1.5">' +
        doc + texto + '<div style="text-align:right;font-size:10.5px;color:rgba(255,255,255,.65);margin-top:5px">' +
        new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) + ' ✓✓</div></div>' +
        '<p style="color:rgba(255,255,255,.45);font-size:11.5px;margin-top:14px">' + textoWhatsApp(S.campana.cuerpo || '').length + ' caracteres</p></div></body></html>';
    }
    // cuántos van a recibirlo de verdad
    var resumen = document.getElementById('utwi-resumen-envio');
    if (!resumen) return;
    destinatariosDeCampana().then(function (todos) {
      var listos = alcanzables(todos, S.campana.canal);
      resumen.innerHTML = todos.length
        ? '<b>' + listos.length + '</b> de ' + todos.length + ' destinatarios lo recibirán' +
          (todos.length - listos.length ? ' · ' + (todos.length - listos.length) + ' sin ' + (S.campana.canal === 'correo' ? 'correo' : 'celular') : '') + '.'
        : 'Elige un segmento o selecciona contactos en la pestaña Contactos.';
    }).catch(function (e) { resumen.textContent = String(e.message || e); });
  }

  // ---------- Plantillas ----------
  var COTIZADOR_URL = 'https://app.uptowine.cl/cotizador.html';
  function vistaCotizador() {
    return '<div class="cab"><h1>Cotizador</h1><div class="sp"><span class="dim">Arma la cotización y pulsa <b>Enviar por la intranet</b>: se abre una campaña con el PDF adjunto y el link de pago, para correo o WhatsApp.</span> ' +
      '<button class="btn sec" id="utwi-cot-hist">' + rotuloHistorialCot() + '</button></div></div>' +
      '<div id="utwi-cot-msg" class="dim"></div>' +
      '<div id="utwi-cot-lista">' + (S.verCotizaciones ? listaCotizacionesHtml() : '') + '</div>' +
      '<iframe class="cotizador" id="utwi-cotizador" title="Cotizador Up to Wine"></iframe>';
  }
  // ---- Historial del cotizador: cada cotización guardada o enviada, para reabrir, duplicar o borrar ----
  // La vista del cotizador no se repinta (pintar() respeta el iframe), asi que la lista y los
  // avisos se tocan directo en el DOM.
  function rotuloHistorialCot() {
    return S.verCotizaciones ? 'Ocultar historial' : '📂 Historial' + (S.cotizaciones.length ? ' (' + S.cotizaciones.length + ')' : '');
  }
  // ---------- Netos para factura ----------
  // Lista de precios (tabla lista_precios, cargada desde la planilla del Emporio) + descuento
  // variable -> neto unitario para escribir en la factura, con IVA e ILA y el total que cuadra.
  function cargarListaPrecios() {
    try { var g = JSON.parse(localStorage.getItem('utwi.netos') || 'null'); if (g && g.lineas) S.netos = { q: '', desc: Number(g.desc) || 0, lineas: g.lineas }; } catch (e) {}
    // El catalogo es el mismo del cotizador; si falla, queda la planilla sola.
    var tienda = fetch(SB_URL + '/functions/v1/catalogo', { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } })
      .then(function (r) { return r.json(); }).then(function (d) { return Array.isArray(d) ? d : []; }, function () { return []; });
    return Promise.all([sb.from('lista_precios').select('id,vina,etiqueta,pvp,ila,producto_id').order('orden').limit(1000), tienda]).then(function (r) {
      S.catalogo = r[1];
      S.listaPrecios = fusionarPrecios(r[0].error ? [] : (r[0].data || []), S.catalogo);
      if (S.vista === 'netos') pintar();
    });
  }
  function netosGuardar() { try { localStorage.setItem('utwi.netos', JSON.stringify({ desc: S.netos.desc, lineas: S.netos.lineas })); } catch (e) {} }
  function sinTildes(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function netosListaHtml() {
    var palabras = sinTildes(S.netos.q).split(/\s+/).filter(Boolean);
    var hallados = S.listaPrecios.filter(function (p) {
      var h = sinTildes(p.nombre + ' ' + p.buscar);
      return palabras.every(function (w) { return h.indexOf(w) !== -1; });
    });
    if (!S.listaPrecios.length) return '<p class="dim" style="padding:10px 4px">La lista de precios está vacía. Falta correr <code>intranet-netos.sql</code> en Supabase.</p>';
    return hallados.slice(0, 60).map(function (p) {
      return '<button class="nt-item" data-nt-add="' + p.id + '"><span>' + esc(p.nombre) + (p.ila ? '' : ' <span class="mini">(sin ILA)</span>') +
        (p.planilla === null ? ' <span class="mini">(solo tienda)</span>' : p.web && p.web !== p.planilla ? '<span class="mini" style="display:block">planilla ' + plata(p.planilla) + ' · tienda ' + plata(p.web) + '</span>' : '') + '</span><b>' + plata(p.pvp) + '</b></button>';
    }).join('') + (hallados.length > 60 ? '<p class="mini" style="padding:8px 4px">' + (hallados.length - 60) + ' más: afina la búsqueda.</p>' : '') +
      (!hallados.length ? '<p class="dim" style="padding:10px 4px">Nada con ese nombre. Usa «Línea libre» para escribir el producto a mano.</p>' : '');
  }
  function netosTotalesHtml(t) {
    var fila = function (a, b, fuerte) { return '<div class="dato"><span>' + a + '</span>' + (fuerte ? '<b style="font-size:17px">' + b + '</b>' : '<b>' + b + '</b>') + '</div>'; };
    return fila('Neto', plata(t.neto)) + fila('IVA 19%', plata(t.iva)) + fila('ILA 20,5% (sobre ' + plata(t.netoIla) + ')', plata(t.ila)) +
      fila('Total factura', plata(t.total), true) +
      '<p class="mini" style="margin-top:8px">Precio pactado (PVP con descuento): ' + plata(t.objetivo) + '.' +
      (t.diferencia ? ' La factura queda ' + plata(Math.abs(t.diferencia)) + (t.diferencia > 0 ? ' arriba' : ' abajo') + ' por el redondeo de los netos al peso.' : ' Cuadra exacto.') + '</p>';
  }
  function vistaNetos() {
    var n = S.netos, t = totalesNetos(n.lineas);
    var filas = n.lineas.map(function (l, i) {
      var c = t.lineas[i];
      return '<tr><td>' + (l.libre ? '<input class="nt-nom" id="utwi-nt-nom-' + i + '" data-nt="nombre" data-i="' + i + '" value="' + esc(l.nombre) + '" placeholder="Producto">' : esc(l.nombre)) + '</td>' +
        '<td class="num"><input class="nt-num" type="number" min="0" step="1" inputmode="numeric" id="utwi-nt-cant-' + i + '" data-nt="cant" data-i="' + i + '" value="' + esc(l.cant) + '"></td>' +
        '<td class="num"><input class="nt-num" type="number" min="0" step="10" inputmode="numeric" id="utwi-nt-pvp-' + i + '" data-nt="pvp" data-i="' + i + '" value="' + esc(l.pvp) + '"></td>' +
        '<td class="num"><input class="nt-num" type="number" min="0" max="100" step="0.5" inputmode="decimal" id="utwi-nt-desc-' + i + '" data-nt="desc" data-i="' + i + '" value="' + esc(l.desc) + '"></td>' +
        '<td class="num dim" id="utwi-nt-precio-' + i + '">' + plata(c.precio) + '</td>' +
        '<td class="num" id="utwi-nt-neto-' + i + '"><b>' + plata(c.neto) + '</b></td>' +
        '<td class="num" id="utwi-nt-linea-' + i + '">' + plata(c.netoLinea) + '</td>' +
        '<td style="text-align:center"><input type="checkbox" data-nt-ila="' + i + '"' + (l.ila !== false ? ' checked' : '') + ' title="Lleva ILA 20,5% (vino, espumante, sidra, cerveza)"></td>' +
        '<td><button class="btn sec mini" data-nt-quita="' + i + '" aria-label="Quitar">×</button></td></tr>';
    }).join('') || '<tr><td colspan="9" class="dim" style="padding:16px">Elige vinos de la lista. El <b>neto unitario</b> es el que se escribe en la factura.</td></tr>';

    return '<div class="cab"><h1>Netos para factura</h1><div class="sp">' +
      '<button class="btn sec" id="utwi-nt-libre">+ Línea libre</button>' +
      '<button class="btn sec" id="utwi-nt-copiar"' + (n.lineas.length ? '' : ' disabled') + '>Copiar detalle</button>' +
      '<button class="btn sec" id="utwi-nt-vaciar"' + (n.lineas.length ? '' : ' disabled') + '>Vaciar</button></div></div>' +
      '<div class="grid" style="grid-template-columns:minmax(240px,320px) minmax(0,1fr);align-items:start" id="utwi-nt-grid">' +
      '<div class="card"><label class="lbl" for="utwi-nt-q" style="margin-top:0">Lista de precios (' + S.listaPrecios.length + ')</label>' +
      '<input id="utwi-nt-q" value="' + esc(n.q) + '" placeholder="Buscar: muelle gran reserva carmenere">' +
      '<div id="utwi-nt-lista" style="max-height:520px;overflow:auto;margin-top:8px">' + netosListaHtml() + '</div></div>' +
      '<div class="card"><div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin-bottom:12px">' +
      '<div><label class="lbl" for="utwi-nt-gdesc" style="margin-top:0">Descuento sobre el PVP (%)</label>' +
      '<input class="nt-num" style="width:110px" type="number" min="0" max="100" step="0.5" inputmode="decimal" id="utwi-nt-gdesc" value="' + esc(n.desc) + '"></div>' +
      '<button class="btn sec" id="utwi-nt-aplicar">Aplicar a todas las líneas</button>' +
      '<span class="dim">Los vinos nuevos entran con este descuento; cada línea se puede cambiar.</span></div>' +
      '<div class="scroll" style="max-height:none"><table class="tabla" style="min-width:640px"><thead><tr><th>Producto</th><th class="num">Cant.</th><th class="num">PVP</th><th class="num">Desc. %</th>' +
      '<th class="num">Precio c/desc.</th><th class="num">Neto unit.</th><th class="num">Neto línea</th><th>ILA</th><th></th></tr></thead><tbody>' + filas + '</tbody></table></div>' +
      '<div id="utwi-nt-tot" style="max-width:420px;margin:14px 0 0 auto">' + (n.lineas.length ? netosTotalesHtml(t) : '') + '</div>' +
      '<p class="ayuda">La lista junta la planilla del Emporio con la tienda: si un vino tiene dos precios, manda el más caro. Neto = precio con descuento ÷ 1,395 (IVA 19% + ILA 20,5% sobre el mismo neto); sin ILA, ÷ 1,19. En la factura los impuestos se calculan sobre la suma de netos.</p>' +
      '</div></div>';
  }
  // Tecleo en una linea: se recalcula sin repintar, para no perder el foco del campo.
  function netosRefrescar() {
    var t = totalesNetos(S.netos.lineas);
    t.lineas.forEach(function (c, i) {
      if ($('utwi-nt-precio-' + i)) $('utwi-nt-precio-' + i).textContent = plata(c.precio);
      if ($('utwi-nt-neto-' + i)) $('utwi-nt-neto-' + i).innerHTML = '<b>' + plata(c.neto) + '</b>';
      if ($('utwi-nt-linea-' + i)) $('utwi-nt-linea-' + i).textContent = plata(c.netoLinea);
    });
    if ($('utwi-nt-tot')) $('utwi-nt-tot').innerHTML = S.netos.lineas.length ? netosTotalesHtml(t) : '';
    netosGuardar();
  }
  function netosDetalleTexto() {
    var t = totalesNetos(S.netos.lineas);
    return ['Cant.\tProducto\tNeto unit.\tNeto línea'].concat(S.netos.lineas.map(function (l, i) {
      return l.cant + '\t' + (l.nombre || 'Producto') + '\t' + t.lineas[i].neto + '\t' + t.lineas[i].netoLinea;
    })).concat(['', 'Neto\t' + t.neto, 'IVA 19%\t' + t.iva, 'ILA 20,5%\t' + t.ila, 'Total\t' + t.total]).join('\n');
  }
  function conectarNetos() {
    if (!$('utwi-nt-q')) return;
    var n = S.netos;
    var agregar = function () {
      cada('[data-nt-add]', function (b) {
        b.onclick = function () {
          var p = S.listaPrecios.filter(function (x) { return String(x.id) === b.getAttribute('data-nt-add'); })[0]; if (!p) return;
          n.lineas.push({ nombre: p.nombre.replace(' · ', ' '), pvp: p.pvp, cant: 1, desc: n.desc, ila: p.ila });
          netosGuardar(); pintar();
        };
      });
    };
    agregar();
    $('utwi-nt-q').oninput = function () { n.q = this.value; $('utwi-nt-lista').innerHTML = netosListaHtml(); agregar(); };
    $('utwi-nt-gdesc').oninput = function () { n.desc = Math.min(100, Math.max(0, Number(this.value) || 0)); netosGuardar(); };
    $('utwi-nt-aplicar').onclick = function () { n.lineas.forEach(function (l) { l.desc = n.desc; }); netosGuardar(); pintar(); };
    $('utwi-nt-libre').onclick = function () { n.lineas.push({ nombre: '', pvp: 0, cant: 1, desc: n.desc, ila: true, libre: true }); netosGuardar(); pintar(); };
    $('utwi-nt-vaciar').onclick = function () { n.lineas = []; netosGuardar(); pintar(); };
    $('utwi-nt-copiar').onclick = function () {
      var b = this, txt = netosDetalleTexto();
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { b.textContent = '¡Copiado!'; setTimeout(function () { b.textContent = 'Copiar detalle'; }, 1500); },
        function () { window.prompt('Copia el detalle:', txt); });
    };
    cada('[data-nt]', function (i) {
      i.oninput = function () {
        var l = n.lineas[Number(i.getAttribute('data-i'))], k = i.getAttribute('data-nt'); if (!l) return;
        l[k] = k === 'nombre' ? i.value : (i.value === '' ? '' : Math.max(0, Number(i.value) || 0));
        netosRefrescar();
      };
    });
    cada('[data-nt-ila]', function (c) { c.onchange = function () { n.lineas[Number(c.getAttribute('data-nt-ila'))].ila = c.checked; netosRefrescar(); }; });
    cada('[data-nt-quita]', function (b) { b.onclick = function () { n.lineas.splice(Number(b.getAttribute('data-nt-quita')), 1); netosGuardar(); pintar(); }; });
  }

  // ==ADM== (de aquí hasta el cierre va solo en administracion.js; deploy-intranet.sh lo saca de intranet.js)
  // ---------- Administración (solo dueños: tabla adm_duenos, la base no le entrega nada a nadie más) ----------
  function hoyLocal() { return fechaLocal(new Date()).slice(0, 10); }
  function mesCorto(m) { return MESES[Number(m.slice(5, 7)) - 1].slice(0, 3) + ' ' + m.slice(2, 4); }
  function soloNumero(v) { return Number(String(v == null ? '' : v).replace(/\D/g, '')) || 0; }
  function platas(n) { return n < 0 ? '<span class="neg">−' + plata(-n) + '</span>' : plata(n); }

  // el servidor entrega 1.000 filas por respuesta: se pide de a páginas
  function leerTodo(armar) {
    var filas = [];
    function pagina(desde) {
      return armar().range(desde, desde + 999).then(function (r) {
        if (r.error) throw new Error(r.error.message);
        filas = filas.concat(r.data || []);
        return (r.data || []).length === 1000 ? pagina(desde + 1000) : filas;
      });
    }
    return pagina(0);
  }

  function cargarAdmin() {
    var desde = mesesHasta(hoyLocal().slice(0, 7), 13)[0] + '-01';   // 13 meses + todo lo pendiente
    return Promise.all([
      leerTodo(function () { return sb.from('adm_movimientos').select('*').or('pagado_en.is.null,pagado_en.gte.' + desde + ',fecha.gte.' + desde).order('id'); }),
      sb.from('contactos').select('id,nombre,email,comuna,club_estado,club_canal,club_plan,club_monto,club_alta,club_ultimo_pago').not('club_estado', 'is', null).limit(1000),
      sb.from('membresias_eventos').select('de,a,fecha').gte('fecha', desde).limit(1000),
      sb.from('adm_emporio_mes').select('*').gte('mes', desde.slice(0, 7)).order('mes'),
      leerTodo(function () { return sb.from('adm_club_socios').select('*').order('id'); }).catch(function () { return []; }),
      sb.from('membresias').select('canal,id_externo,plan,monto,estado,alta,ultimo_pago,contacto:contactos(nombre,email,celular,rut)').in('canal', ['reveniu', 'mercadopago']).limit(1000),
      // cobros reales de las pasarelas: 25 meses, para reconocer los planes anuales
      leerTodo(function () { return sb.from('adm_cobros').select('id,canal,suscripcion,fecha,monto,detalle').eq('estado', 'ok').gte('fecha', mesesHasta(hoyLocal().slice(0, 7), 25)[0] + '-01').order('id'); }).catch(function () { return []; }),
      leerTodo(function () { return sb.from('adm_club_vinos').select('*').order('anio').order('mes').order('orden'); }).catch(function () { return []; }),
      // lo pagado con la tarjeta de Matías y sus devoluciones, de todos los años (el teléfono viene desde 2018)
      leerTodo(function () { return sb.from('adm_movimientos').select('id,tipo,categoria,medio,monto,fecha,pagado_en,detalle').or('medio.eq."' + MEDIO_DUENO + '",categoria.eq."' + CAT_DEVOLUCION + '"').order('id'); }).catch(function () { return []; }),
      leerTodo(function () { return sb.from('adm_precios_compra').select('*').order('id'); }).catch(function () { return []; }),
      leerTodo(function () { return sb.from('adm_stock').select('*').order('id'); }).catch(function () { return []; }),
      // vendedores: si algo de esto no se lee, la pestaña lo dice y no calcula (un saldo a medias haría pagar de más)
      Promise.all([leerTodo(function () { return sb.from('adm_ventas_vendedor').select('*').order('id'); }), sb.from('adm_comision_reglas').select('reglas').maybeSingle(),
        leerTodo(function () { return sb.from('adm_movimientos').select('id,contraparte,monto,fecha,id_externo').like('id_externo', 'comision-%').order('id'); }),
        leerTodo(function () { return sb.from('adm_vendedores').select('*').order('codigo'); }), leerTodo(function () { return sb.from('adm_referidos').select('*').eq('descartado', false).order('id'); })]).catch(function (e) { return e; }),
    ]).then(function (r) {
      var vd = r[11];
      S.adm.vend = Array.isArray(vd) && vd[1].data ? { ventas: vd[0], reglas: vd[1].data.reglas, pagos: vd[2], vendedores: vd[3], referidos: vd[4] } : { error: (vd && vd.message) || (vd[1].error || {}).message || 'faltan las reglas de comisión' };
      S.adm.precios = r[9];
      S.adm.stock = r[10];   // copia de la Existencia de la planilla «Pedidos 2026», con costo y precio
      S.adm.deuda = r[8];
      S.adm.vinos = r[7];   // los 6 vinos de cada mes (planilla «Club de Amigos», pestaña VIÑAS CLUB) con su costo
      S.adm.club = r[4];   // la planilla mensual de socios: todos los meses
      if (!S.adm.clubMes || admMesesClub().indexOf(S.adm.clubMes) < 0) S.adm.clubMes = admMesesClub()[0] || '';
      S.adm.membresias = r[5].data || []; S.adm.cobros = r[6];
      S.adm.emporio = r[3].data || [];
      // al flujo: del Emporio solo el costo de los vinos; del club, lo que pagan los socios de cada mes
      S.adm.movs = r[0].filter(function (m) { return m.origen !== 'club' || !S.adm.club.length; }).concat(emporioMovs(S.adm.emporio), clubMovs(S.adm.club));
      S.adm.socios = r[1].data || []; S.adm.eventos = r[2].data || []; S.adm.listo = true;
      if (S.vista === 'admin') pintar();
    }).catch(function (e) {
      S.adm.listo = true;
      if (S.vista === 'admin') aviso('No pudimos leer la administración: ' + e.message, 'err');
    });
  }

  function admCampo(rotulo, control) {   // el rótulo queda atado al campo por el id que trae el control
    return '<div><label class="lbl" style="margin-top:0" for="' + (/ id="([^"]+)"/.exec(control) || [])[1] + '">' + rotulo + '</label>' + control + '</div>';
  }
  function admInput(grupo, clave, valor, extra) {
    return '<input data-adm-' + grupo + '="' + clave + '" id="utwi-adm-' + grupo + '-' + clave + '" value="' + esc(valor == null ? '' : valor) + '" ' + (extra || '') + '>';
  }
  function admSelect(grupo, clave, valor, opciones) {
    return '<select data-adm-' + grupo + '="' + clave + '" id="utwi-adm-' + grupo + '-' + clave + '">' + opciones.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, t = Array.isArray(o) ? o[1] : o;
      return '<option value="' + esc(v) + '"' + (v === valor ? ' selected' : '') + '>' + esc(t) + '</option>';
    }).join('') + '</select>';
  }
  function admQuien(m) {
    return '<b>' + esc(m.contraparte || m.detalle || m.categoria || 'Sin nombre') + '</b>' +
      '<div class="mini">' + esc([m.documento ? 'N° ' + m.documento : '', m.contraparte ? m.detalle : '', m.categoria].filter(Boolean).join(' · ')) + '</div>';
  }

  function vistaAdmin() {
    var a = S.adm, hoy = hoyLocal();
    var titulo = (ADM_MENU.filter(function (t) { return t[0] === a.tab; })[0] || ADM_MENU[0])[1];
    var gt = a.gtab || 'resumen';
    return '<div class="cab"><h1>' + titulo + '</h1><span class="pill crim">Solo dueños</span><div class="sp">' +
      (a.tab === 'ventas' ? '<button class="btn sec" id="utwi-adm-web"' + (S.ocupado ? ' disabled' : '') + '>Traer ventas web</button>' : '') +
      '<button class="btn sec" id="utwi-adm-recargar">Actualizar</button></div></div>' +
      (a.tab === 'gastos' ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">' + [['resumen', 'Resumen']].concat(GRUPOS_GASTO).map(function (t) {
        return '<button class="chip' + (gt === t[0] ? ' on' : '') + '" data-adm-gtab="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div>' : '') +
      (!a.listo ? '<p class="dim">Cargando…</p>'
        : a.tab === 'gastos' ? (gt === 'resumen' ? admGastosResumen() : admGastos(gt) + admCuentas(hoy, gt)) : a.tab === 'club' ? admClub(hoy) : a.tab === 'ventas' ? admVentas(hoy) : a.tab === 'emporio' ? admEmporio(hoy) : a.tab === 'precios' ? admPrecios() : a.tab === 'stock' ? admStock() : a.tab === 'vendedores' ? admVendedores(hoy) : admResumen(hoy) + admBalance(hoy) + admFlujo(hoy));
  }
  var ADM_MENU = [['resumen', 'Resumen'], ['gastos', 'Gastos mensuales'], ['club', 'Club de amigos'], ['emporio', 'Emporio'], ['precios', 'Precios de compra'], ['stock', 'Stock valorizado'], ['ventas', 'Ventas'], ['vendedores', 'Vendedores']];

  function admResumen(hoy) {
    var a = S.adm, mes = hoy.slice(0, 7);
    var fl = flujoCaja(a.movs, mes, 6), act = fl[5], pe = pendientesAdm(a.movs, hoy), rc = resumenClub(a.club.length ? sociosDePlanilla(admPlanilla(admMesesClub()[0])) : a.socios), vt = ventasPorMes(a.movs, mes, 1)[0];
    var proximos = pe.lista.slice(0, 7).map(function (m) {
      return '<div class="dato"><span>' + admQuien(m) + '</span><span style="text-align:right;white-space:nowrap"><b style="color:var(--tx)">' + plata(m.monto) + '</b><br>' +
        '<span class="pill ' + (m.vencida ? 'crim' : m.tipo === 'egreso' ? 'warn' : 'ok') + '">' + (m.tipo === 'egreso' ? 'pagar' : 'cobrar') + ' · ' + (m.vence ? fechaCorta(m.vence) : 'sin fecha') + '</span></span></div>';
    }).join('') || '<p class="mini">Nada pendiente de pago ni de cobro.</p>';
    return '<div class="grid g4">' +
      kpi(plata(act.ingreso), 'ingresos de ' + MESES[Number(mes.slice(5)) - 1]) +
      kpi(plata(act.egreso), 'egresos del mes') +
      kpi(platas(act.neto), 'flujo neto del mes') +
      kpi(plata(vt.total), 'ventas del mes (web ' + plata(vt.web) + ' · club ' + plata(vt.club) + ' · manual ' + plata(vt.manual) + ')') +
      '</div><div class="grid g4" style="margin-top:12px">' +
      kpi(plata(pe.porPagar), 'por pagar' + (pe.vencidoPagar ? ' · <span class="neg">vencido ' + plata(pe.vencidoPagar) + '</span>' : '')) +
      kpi(plata(pe.porCobrar), 'por cobrar' + (pe.vencidoCobrar ? ' · <span class="neg">vencido ' + plata(pe.vencidoCobrar) + '</span>' : '')) +
      kpi(rc.al_dia, 'socios del club al día' + (rc.moroso ? ' · ' + rc.moroso + ' morosos' : '')) +
      kpi(plata(rc.cuota), 'cuotas del club al mes') +
      '</div><div class="card" style="margin:12px 0">' + '<h3>Próximos vencimientos</h3>' + proximos + '</div>';
  }

  function admCuentas(hoy, grupo) {
    var a = S.adm, f = a.f;
    var pagar = f.tipo !== 'ingreso', cats = CAT_EGR.filter(function (c) { return grupoGasto(c) === grupo; });
    // plegado al final: lo primero es el detalle por mes (12-12); los pagos se marcan ahí mismo
    return '<details class="card" style="margin-top:12px" data-adm-form' + (a.fAbierto ? ' open' : '') + '><summary style="cursor:pointer"><b>+ ' + (grupo === 'sueldos' ? 'Agregar sueldo u honorario' : grupo === 'operacionales' ? 'Agregar gasto operacional' : 'Agregar factura o pago') + '</b></summary><div class="grid g4" style="margin-top:10px">' +
      (grupo === 'compras' ? admCampo('Tipo', admSelect('f', 'tipo', f.tipo, [['egreso', 'Por pagar (proveedor o gasto)'], ['ingreso', 'Por cobrar (cliente)']])) : '') +
      admCampo(pagar ? 'Proveedor' : 'Cliente', admInput('f', 'contraparte', f.contraparte, 'placeholder="' + (pagar ? 'Viña, transporte, arriendo…' : 'Nombre o empresa') + '"')) +
      admCampo('N° de factura o boleta', admInput('f', 'documento', f.documento)) +
      admCampo('Categoría', admSelect('f', 'categoria', f.categoria, pagar ? cats : CAT_ING)) +
      admCampo('Monto total ($)', admInput('f', 'monto', f.monto, 'inputmode="numeric" placeholder="0"')) +
      admCampo('Fecha del documento', admInput('f', 'fecha', f.fecha || hoy, 'type="date"')) +
      admCampo('Vence', admInput('f', 'vence', f.vence, 'type="date"')) +
      admCampo('Detalle', admInput('f', 'detalle', f.detalle, 'placeholder="Opcional"')) +
      '</div><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:12px">' +
      '<label style="display:flex;gap:7px;align-items:center"><input type="checkbox" style="width:16px;height:16px" data-adm-f="pagada" id="utwi-adm-f-pagada"' + (f.pagada ? ' checked' : '') + '> Ya está ' + (pagar ? 'pagada' : 'cobrada') + '</label>' +
      (f.pagada ? '<span style="width:170px">' + admInput('f', 'pagado_en', f.pagado_en || hoy, 'type="date" aria-label="Fecha de pago"') + '</span>' : '') +
      (pagar ? '<label style="display:flex;gap:7px;align-items:center"><input type="checkbox" style="width:16px;height:16px" data-adm-f="personal" id="utwi-adm-f-personal"' + (f.personal ? ' checked' : '') + '> Lo pagó Matías con su tarjeta personal</label>' : '') +
      '<button class="btn" id="utwi-adm-guardar" style="margin-left:auto"' + (S.ocupado ? ' disabled' : '') + '>Guardar</button></div></details>';

  }

  // Gastos mensuales · Resumen: el total de cada mes en compras, sueldos y operacionales
  function admGastosResumen() {
    var meses = gastosPorMes(S.adm.movs), tot = { compras: 0, sueldos: 0, operacionales: 0, total: 0, pagado: 0 }, pagado = {};
    // lo que salió de la caja ese mes (= egresos del flujo de caja), para comparar con el total por fecha de factura
    S.adm.movs.forEach(function (m) { if (m.tipo === 'egreso' && m.pagado_en && !esDevolucion(m)) { var k = String(m.pagado_en).slice(0, 7); pagado[k] = (pagado[k] || 0) + (Number(m.monto) || 0); } });
    if (!meses.length) return '<div class="card"><p class="dim">Todavía no hay gastos cargados.</p></div>';
    var filas = meses.map(function (x) {
      var g = { compras: 0, sueldos: 0, operacionales: 0 };
      x.filas.forEach(function (m) { g[grupoGasto(m.categoria)] += Number(m.monto) || 0; });
      GRUPOS_GASTO.forEach(function (t) { tot[t[0]] += g[t[0]]; }); tot.total += x.total;
      return '<tr><td>' + mesLargo(x.mes) + '</td>' + GRUPOS_GASTO.map(function (t) {
        return '<td class="num">' + (g[t[0]] ? '<button class="chip" style="white-space:nowrap" data-adm-gtab="' + t[0] + '" data-adm-gmes="' + x.mes + '">' + plata(g[t[0]]) + '</button>' : '<span class="dim">—</span>') + '</td>';
      }).join('') + '<td class="num"><b>' + plata(x.total) + '</b></td><td class="num dim">' + plata(pagado[x.mes] || 0) + '</td></tr>';
    }).join('');
    meses.forEach(function (x) { tot.pagado += pagado[x.mes] || 0; });
    return '<div class="card"><h3>Totales mensuales</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:780px"><thead><tr><th>Mes</th>' +
      GRUPOS_GASTO.map(function (t) { return '<th class="num">' + t[1] + '</th>'; }).join('') + '<th class="num">Total</th><th class="num">Pagado en el mes</th></tr></thead><tbody>' + filas +
      '<tr><td><b>Total</b></td>' + GRUPOS_GASTO.map(function (t) { return '<td class="num"><b>' + plata(tot[t[0]]) + '</b></td>'; }).join('') + '<td class="num"><b>' + plata(tot.total) + '</b></td><td class="num"><b>' + plata(tot.pagado) + '</b></td></tr></tbody></table></div>' +
      '<p class="ayuda">Cada gasto cuenta en el mes de su documento, con IVA. Toca un monto para ver su detalle. <b>Pagado en el mes</b> es lo que salió de la caja ese mes (igual a los egresos del flujo de caja): difiere del total porque muchas facturas se pagan el mes siguiente y otras siguen pendientes.</p></div>' + admDeudaDueno();
  }
  function admDeudaDueno() {
    var a = S.adm, d = deudaDueno(a.deuda || []), hoy = hoyLocal();
    var devs = (a.deuda || []).filter(esDevolucion).sort(function (x, y) { return x.fecha < y.fecha ? 1 : -1; }).map(function (m) {
      return '<div class="dato"><span>' + fechaCorta(m.fecha) + (m.detalle ? ' <span class="mini">· ' + esc(m.detalle) + '</span>' : '') + '</span><span><b>' + plata(m.monto) + '</b> <button class="btn sec mini" data-adm-borrar="' + m.id + '" aria-label="Borrar">×</button></span></div>';
    }).join('');
    return '<div class="card" style="margin-top:12px"><h3>Lo que la empresa le debe a Matías</h3>' +
      '<div class="grid g3" style="margin-top:10px">' + kpi(plata(d.pagado), 'pagado con su tarjeta personal') + kpi(plata(d.devuelto), 'ya devuelto') + kpi(d.saldo > 0 ? '<span class="neg">' + plata(d.saldo) + '</span>' : platas(d.saldo), d.saldo < 0 ? 'devuelto de más' : 'saldo por devolver') + '</div>' +
      (d.anios.length ? '<div class="scroll" style="max-height:none;margin-top:10px"><table class="tabla" style="min-width:420px"><thead><tr><th>Año</th><th class="num">Pagó Matías</th><th class="num">Devuelto</th></tr></thead><tbody>' +
        d.anios.map(function (x) { return '<tr><td>' + x.anio + '</td><td class="num">' + (x.pagado ? plata(x.pagado) : '—') + '</td><td class="num">' + (x.devuelto ? plata(x.devuelto) : '—') + '</td></tr>'; }).join('') + '</tbody></table></div>' : '') +
      '<div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin-top:12px">' +
      admCampo('Devolución a Matías ($)', admInput('dv', 'monto', (a.dv || {}).monto, 'inputmode="numeric" placeholder="0"')) +
      admCampo('Fecha', admInput('dv', 'fecha', (a.dv || {}).fecha || hoy, 'type="date"')) +
      admCampo('Detalle', admInput('dv', 'detalle', (a.dv || {}).detalle, 'placeholder="Transferencia, opcional"')) +
      '<button class="btn" id="utwi-adm-devolver"' + (S.ocupado ? ' disabled' : '') + '>Registrar devolución</button></div>' +
      (devs ? '<h3 style="margin-top:14px">Devoluciones registradas</h3>' + devs : '') +
      '<p class="ayuda">Suma, de todos los años, los gastos marcados «Lo pagó Matías con su tarjeta personal» (teléfono desde 2018, Jumpseller, Manychat, Canva…). Cuando la empresa le transfiera, regístralo aquí: baja el saldo, pero no cuenta como gasto nuevo ni sale otra vez en el flujo de caja.</p></div>';
  }

  // Compras y gastos: resumen de los meses por categoría y, del mes elegido, cada factura con lo comprado
  function admGastos(grupo) {
    var a = S.adm, meses = gastosPorMes(a.movs.filter(function (m) { return grupoGasto(m.categoria) === grupo; }));
    if (!meses.length) return '<div class="card" style="margin-bottom:12px"><p class="dim">Todavía no hay gastos cargados aquí. Se agregan con el formulario de abajo.</p></div>';
    var cats = CAT_EGR.filter(function (c) { return meses.some(function (g) { return g.cat[c]; }); });
    meses.forEach(function (g) { Object.keys(g.cat).forEach(function (c) { if (cats.indexOf(c) < 0) cats.push(c); }); });
    var g = meses.filter(function (x) { return x.mes === a.gastoMes; })[0] || meses[0], tot = {}, todo = 0;
    var resumen = meses.map(function (x) {
      todo += x.total;
      return '<tr' + (x.mes === g.mes ? ' style="background:rgba(0,0,0,.04)"' : '') + '><td><button class="chip' + (x.mes === g.mes ? ' on' : '') + '" style="white-space:nowrap" data-adm-gmes="' + x.mes + '">' + mesCorto(x.mes) + '</button></td>' +
        cats.map(function (c) { tot[c] = (tot[c] || 0) + (x.cat[c] || 0); return '<td class="num dim">' + (x.cat[c] ? plata(x.cat[c]) : '—') + '</td>'; }).join('') + '<td class="num"><b>' + plata(x.total) + '</b></td></tr>';
    }).join('');
    // cada mes con todos sus gastos, separados por categoría; abierto el mes elegido
    var detalle = meses.map(function (x) {
      var filas = cats.filter(function (c) { return x.cat[c]; }).sort(function (c1, c2) { return x.cat[c2] - x.cat[c1]; }).map(function (c) {
        return '<tr><td colspan="4" style="background:rgba(0,0,0,.04)"><b>' + esc(c) + '</b></td><td class="num" style="background:rgba(0,0,0,.04)"><b>' + plata(x.cat[c]) + '</b></td><td style="background:rgba(0,0,0,.04)"></td></tr>' +
          x.filas.filter(function (m) { return (m.categoria || 'Otro gasto') === c; }).sort(function (m1, m2) { return m2.monto - m1.monto; }).map(function (m) {
            return '<tr><td style="white-space:nowrap">' + fechaCorta(m.fecha) + '</td><td><b>' + esc(m.contraparte || '—') + '</b>' + (m.documento ? '<div class="mini">' + esc(m.documento) + '</div>' : '') + '</td>' +
              '<td colspan="2">' + esc(m.detalle || '').replace(/\n/g, '<br>') + '</td><td class="num">' + plata(m.monto) + '</td>' +
              '<td style="text-align:right;white-space:nowrap">' + (m.pagado_en
                ? '<span class="pill gris">Pagada ' + fechaCorta(m.pagado_en).slice(0, 5) + '</span> <button class="btn sec mini" data-adm-deshacer="' + m.id + '">Deshacer</button>'
                : '<span class="pill ' + (m.vence && m.vence < hoyLocal() ? 'crim' : 'warn') + '">Pendiente' + (m.vence ? ' · vence ' + fechaCorta(m.vence).slice(0, 5) : '') + '</span> <button class="btn mini" data-adm-pagar="' + m.id + '">Pagada</button>') +
              ' <button class="btn sec mini" data-adm-borrar="' + m.id + '" aria-label="Borrar">×</button></td></tr>';
          }).join('');
      }).join('');
      return '<details class="card" style="margin-top:12px"' + (x.mes === g.mes ? ' open' : '') + '><summary style="cursor:pointer;display:flex;justify-content:space-between;gap:12px"><b>' + mesLargo(x.mes) + '</b><b>' + plata(x.total) + '</b></summary>' +
        '<div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:860px"><thead><tr><th>Fecha</th><th>Proveedor</th><th colspan="2">Detalle</th><th class="num">Monto</th><th style="text-align:right">Pago</th></tr></thead><tbody>' + filas + '</tbody></table></div></details>';
    }).join('');
    return '<div class="cab"><h2 style="margin:0">Detalle por mes</h2></div>' + detalle +
      '<div class="card" style="margin:12px 0"><h3>' + GRUPOS_GASTO.filter(function (t) { return t[0] === grupo; })[0][1] + ' por mes</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:' + (220 + cats.length * 110) + 'px"><thead><tr><th>Mes</th>' +
      cats.map(function (c) { return '<th class="num">' + esc(c) + '</th>'; }).join('') + '<th class="num">Total</th></tr></thead><tbody>' + resumen +
      '<tr><td><b>Total</b></td>' + cats.map(function (c) { return '<td class="num">' + plata(tot[c] || 0) + '</td>'; }).join('') + '<td class="num"><b>' + plata(todo) + '</b></td></tr></tbody></table></div>' +
      '<p class="ayuda">Cada factura cuenta en el mes de su fecha de emisión, con IVA. Toca un mes para abrir su detalle arriba.</p></div>';
  }

  function admBalance(hoy) {
    var b = balanceMensual(S.adm.movs, hoy.slice(0, 7), 12), t = { ingreso: 0, gasto: 0 };
    var filas = b.map(function (f) {
      t.ingreso += f.ingreso; t.gasto += f.gasto;
      return '<tr><td>' + mesCorto(f.mes) + '</td><td class="num">' + plata(f.ingreso) + '</td><td class="num">' + plata(f.gasto) + '</td><td class="num"><b>' + platas(f.resultado) + '</b></td><td class="num">' + platas(f.acumulado) + '</td></tr>';
    }).join('');
    return '<div class="card" style="margin-bottom:12px"><h3>Balance mensual · ingresos vs gastos · últimos 12 meses</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:560px"><thead><tr><th>Mes</th><th class="num">Ingresos</th><th class="num">Gastos</th><th class="num">Resultado</th><th class="num">Acumulado</th></tr></thead><tbody>' + filas +
      '<tr><td><b>Total</b></td><td class="num"><b>' + plata(t.ingreso) + '</b></td><td class="num"><b>' + plata(t.gasto) + '</b></td><td class="num"><b>' + platas(t.ingreso - t.gasto) + '</b></td><td></td></tr></tbody></table></div>' +
      '<p class="ayuda">Cada ingreso y cada gasto cuenta en el mes de su venta o de su documento, <b>esté pagado o no</b> (por eso no calza con el flujo de caja de abajo). Ingresos: club, ventas web, ventas manuales y Emporio. Gastos: todo lo de Gastos mensuales, incluido lo estimado y lo que se debe. Las devoluciones a Matías no cuentan: el gasto ya está en su mes.</p></div>';
  }
  function admFlujo(hoy) {
    var fl = flujoCaja(S.adm.movs, hoy.slice(0, 7), 12), tot = { ingreso: 0, egreso: 0, neto: 0 }, egr = {};
    var COLS_ING = ['Venta web', 'Club', 'Venta manual', 'Emporio'], sumas = [0, 0, 0, 0, 0];
    var filas = fl.map(function (f) {
      var v = COLS_ING.map(function (c) { return f.ing[c] || 0; });
      v.push(f.ingreso - v.reduce(function (x, y) { return x + y; }, 0));   // otros ingresos
      v.forEach(function (x, i) { sumas[i] += x; });
      tot.ingreso += f.ingreso; tot.egreso += f.egreso; tot.neto += f.neto;
      Object.keys(f.egr).forEach(function (c) { egr[c] = (egr[c] || 0) + f.egr[c]; });
      return '<tr><td>' + mesCorto(f.mes) + '</td>' + v.map(function (x) { return '<td class="num dim">' + (x ? plata(x) : '—') + '</td>'; }).join('') +
        '<td class="num"><b>' + plata(f.ingreso) + '</b></td><td class="num">' + plata(f.egreso) + '</td><td class="num"><b>' + platas(f.neto) + '</b></td><td class="num">' + platas(f.acumulado) + '</td></tr>';
    }).join('');
    var porCat = Object.keys(egr).sort(function (x, y) { return egr[y] - egr[x]; }).map(function (c) {
      return '<div class="dato"><span>' + esc(c) + '</span><b>' + plata(egr[c]) + '</b></div>';
    }).join('') || '<p class="mini">Sin egresos pagados en el período.</p>';
    return '<div class="card"><h3>Flujo de caja mensual · últimos 12 meses</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:880px"><thead><tr><th>Mes</th>' +
      '<th class="num">Web</th><th class="num">Club</th><th class="num">Manual</th><th class="num">Emporio</th><th class="num">Otros</th><th class="num">Ingresos</th><th class="num">Egresos</th><th class="num">Neto</th><th class="num">Acumulado</th></tr></thead>' +
      '<tbody>' + filas + '<tr><td><b>Total</b></td>' + sumas.map(function (x) { return '<td class="num">' + plata(x) + '</td>'; }).join('') +
      '<td class="num"><b>' + plata(tot.ingreso) + '</b></td><td class="num"><b>' + plata(tot.egreso) + '</b></td><td class="num"><b>' + platas(tot.neto) + '</b></td><td></td></tr></tbody></table></div>' +
      '<p class="ayuda">Base caja: cada monto cuenta en el mes en que se pagó o se cobró; lo pendiente no entra hasta marcarlo. ' +
      'El club es lo que pagan los socios de la lista de cada mes (Club de amigos). <b>Emporio</b> es solo el costo de los vinos vendidos ahí, que es lo que entra a Up to Wine (el detalle está en Emporio). Los egresos son los pagos que se registran en Gastos mensuales.</p></div>' +
      '<div class="card" style="margin-top:12px;max-width:520px"><h3>Egresos por categoría · 12 meses</h3>' + porCat + '</div>';
  }

  // Club: planilla mensual de socios, editable, y en el último mes cada socio cruzado contra Reveniu y Mercado Pago
  function admMesesClub() {   // meses con lista, del más nuevo al más antiguo
    var v = {}; S.adm.club.forEach(function (p) { v[p.mes] = 1; });
    return Object.keys(v).sort().reverse();
  }
  function admPlanilla(mes) { return S.adm.club.filter(function (p) { return p.mes === mes; }); }
  function mesLargo(m) { return MESES[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(0, 4); }
  function admClub(hoy) {
    var a = S.adm, meses = admMesesClub();
    if (!meses.length) return admClubCrm(hoy);
    var mes = a.clubMes, planilla = admPlanilla(mes), ultimo = mes === meses[0], sig = siguienteMes(meses[0]);
    // el mes en curso se cruza con el estado de hoy de cada suscripción; los meses cerrados, con sus cobros reales
    var cerrado = mes < hoy.slice(0, 7), val = cerrado ? validarMes(planilla, a.membresias, a.cobros, mes) : validarClub(planilla, a.membresias), c = val.cuenta;
    var rc = resumenClub(sociosDePlanilla(planilla)), ajustes = cerrado ? ajustesDelMes(val.filas) : [];
    var cuenta = function (e) { return planilla.filter(function (p) { return (p.estado || '') === e; }).length; };
    var DIF = { alerta: 1, falta: 1, monto: 1 }, ORDEN = { alerta: 0, falta: 1, monto: 2, manual: 3, sinpago: 4, ok: 5 };
    var PILL = { ok: ['ok', 'Validado'], monto: ['warn', 'Monto distinto'], alerta: ['crim', 'Revisar'], falta: ['crim', 'No aparece'], manual: ['gris', 'Sin cruce'], sinpago: ['gris', 'Sin pago'] };
    var reparto = function (lista) {
      return lista.map(function (p) { return '<div class="dato"><span>' + esc(p.nombre) + ' <span class="mini">· ' + p.n + ' socio' + (p.n === 1 ? '' : 's') + '</span></span><b>' + plata(p.monto) + '</b></div>'; }).join('') || '<p class="mini">Sin socios que paguen.</p>';
    };
    var opciones = function (lista, valor) {
      return lista.map(function (o) { var v = Array.isArray(o) ? o[0] : o, t = Array.isArray(o) ? o[1] : o; return '<option value="' + esc(v) + '"' + (v === valor ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('');
    };
    var visibles = val.filas.filter(function (p) {
      return a.clubVer === 'dif' ? DIF[p.v] : a.clubVer === 'nopagan' ? !pagaSocio(p) : true;
    }).sort(function (x, y) { return ORDEN[x.v] - ORDEN[y.v] || String(x.nombre).localeCompare(String(y.nombre), 'es'); });
    var filas = visibles.map(function (p) {
      var modo = String(p.modo_pago || '').toUpperCase();
      return '<tr' + (pagaSocio(p) ? '' : ' style="opacity:.6"') + '><td><b>' + esc(p.nombre || p.email || 'Sin nombre') + '</b><div class="mini">' + esc([p.plan, p.comuna].filter(Boolean).join(' · ')) + '</div></td>' +
        '<td class="num"><input class="nt-num" style="width:92px" inputmode="numeric" data-cs="importe" data-id="' + p.id + '" id="utwi-cs-importe-' + p.id + '" value="' + esc(Number(p.importe) || 0) + '" aria-label="Importe"></td>' +
        '<td><select style="width:auto;padding:6px 8px" data-cs="modo_pago" data-id="' + p.id + '" id="utwi-cs-modo-' + p.id + '" aria-label="Medio de pago">' + opciones([['', '—']].concat(MODOS_PAGO.indexOf(modo) < 0 && modo ? [modo] : [], MODOS_PAGO), modo) + '</select></td>' +
        '<td><select style="width:auto;padding:6px 8px" data-cs="estado" data-id="' + p.id + '" id="utwi-cs-estado-' + p.id + '" aria-label="Estado del mes">' + opciones(ESTADOS_SOCIO, p.estado || '') + '</select></td>' +
        '<td><input style="min-width:150px;padding:6px 8px" data-cs="nota" data-id="' + p.id + '" id="utwi-cs-nota-' + p.id + '" value="' + esc(p.nota || '') + '" placeholder="Nota del mes" aria-label="Nota"></td>' +
        '<td><span class="pill ' + PILL[p.v][0] + '">' + PILL[p.v][1] + '</span><div class="mini">' + esc(p.nota_cruce) + (p.ultimo_pago ? ' · ' + fechaCorta(p.ultimo_pago) : '') + '</div></td>' +
        '<td><button class="btn sec mini" data-cs-borrar="' + p.id + '" aria-label="Quitar de este mes">×</button></td></tr>';
    }).join('') || '<tr><td colspan="7" class="dim" style="padding:16px">Nadie en esta vista.</td></tr>';
    var sobran = val.sobrantes.map(function (m) {
      var k = m.contacto || {};
      return '<tr><td><b>' + esc(k.nombre || k.email || 'Sin nombre') + '</b><div class="mini">' + esc(m.nota) + '</div></td><td class="dim">' + (DONDE[m.canal] || m.canal) + '</td>' +
        '<td>' + esc(m.plan || '—') + '</td><td class="num">' + (m.monto ? plata(m.monto) : '—') + '</td><td class="dim" style="white-space:nowrap">' + fechaCorta(m.ultimo_pago) + '</td></tr>';
    }).join('');
    var n = a.socioNuevo, alta = !n ? '' : '<div class="card" style="margin-top:12px"><h3>Agregar socio a ' + mesLargo(mes) + '</h3><div class="grid g4" style="margin-top:10px">' +
      admCampo('Nombre', admInput('n', 'nombre', n.nombre)) + admCampo('Plan', admInput('n', 'plan', n.plan, 'placeholder="Duo, Conocedor…"')) +
      admCampo('Importe al mes ($)', admInput('n', 'importe', n.importe, 'inputmode="numeric" placeholder="0"')) + admCampo('Medio de pago', admSelect('n', 'modo_pago', n.modo_pago || '', [['', '—']].concat(MODOS_PAGO))) +
      admCampo('Correo', admInput('n', 'email', n.email, 'type="email"')) + admCampo('Celular', admInput('n', 'celular', n.celular, 'inputmode="tel"')) +
      admCampo('Comuna', admInput('n', 'comuna', n.comuna)) + admCampo('Nota', admInput('n', 'nota', n.nota)) +
      '</div><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn sec" id="utwi-cs-cancelar">Cancelar</button><button class="btn" id="utwi-cs-crear"' + (S.ocupado ? ' disabled' : '') + '>Agregar</button></div></div>';
    return '<div class="card" style="display:flex;flex-direction:row;gap:10px;align-items:flex-end;flex-wrap:wrap">' +
      '<div><label class="lbl" style="margin-top:0" for="utwi-cs-mes">Planilla del mes</label><select id="utwi-cs-mes" style="width:auto;min-width:190px">' + opciones(meses.map(function (m) { return [m, mesLargo(m)]; }), mes) + '</select></div>' +
      '<div><label class="lbl" style="margin-top:0" for="utwi-cs-ver">Ver</label><select id="utwi-cs-ver" style="width:auto">' + opciones([['todos', 'Todos'], ['dif', 'Con diferencias'], ['nopagan', 'No suman al mes']], a.clubVer) + '</select></div>' +
      '<div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sec" id="utwi-cs-nuevo">+ Agregar socio</button>' +
      (ajustes.length ? '<button class="btn" id="utwi-cs-ajustar"' + (S.ocupado ? ' disabled' : '') + '>Ajustar a lo cobrado (' + ajustes.length + ')</button>' : '') +
      '<button class="btn sec" id="utwi-cs-preparar"' + (S.ocupado ? ' disabled' : '') + '>Preparar ' + mesLargo(sig) + '</button></div></div>' + alta +
      '<div class="grid g4" style="margin-top:12px">' +
      kpi(rc.al_dia, 'socios que pagan en ' + mesLargo(mes) + ' (de ' + planilla.length + ' en la lista)') + kpi(plata(rc.cuota), 'cuotas del mes') +
      kpi(cuenta('impago') + ' · ' + cuenta('pausa') + ' · ' + (cuenta('baja') + cuenta('renuncia')), 'impagos · en pausa · bajas del mes') +
      kpi(c.monto + c.alerta + c.falta + val.sobrantes.length, 'diferencias con ' + (cerrado ? 'Reveniu, Mercado Pago y Transdata' : 'Reveniu y Mercado Pago') + ' (' + c.ok + ' validados)') + '</div>' +
      '<div class="grid g2" style="margin-top:12px"><div class="card"><h3>Por plan</h3>' + reparto(rc.planes) + '</div><div class="card"><h3>Por medio de pago</h3>' + reparto(rc.canales) + '</div></div>' +
      admClubVinos(mes) +
      '<div class="card" style="margin-top:12px"><h3>Socios de ' + mesLargo(mes) + ' (' + visibles.length + ')</h3><div class="scroll" style="margin-top:8px;max-height:640px"><table class="tabla" style="min-width:940px"><thead><tr><th>Socio</th><th class="num">Importe</th><th>Medio de pago</th><th>Estado del mes</th><th>Nota</th>' +
      '<th>' + (cerrado ? 'Cobro del mes' : 'Cruce con la pasarela') + '</th><th></th></tr></thead><tbody>' + filas + '</tbody></table></div>' +
      '<p class="ayuda">Cada mes tiene su propia lista. El importe, el medio de pago, el estado y la nota se cambian aquí mismo y se guardan solos. Suman a las cuotas del mes los socios con importe que no estén impagos, en pausa ni de baja. ' +
      'Los planes anuales van con el cobro anual dividido en 12. «Preparar» copia esta lista al mes siguiente, sin los que se dieron de baja ni los que renunciaron. «Renunció (último mes)» marca el último mes de quien se va: ese mes sigue sumando.' + (cerrado ? ' En un mes cerrado el cruce mira los cobros reales de ese mes en Reveniu, Mercado Pago y Transdata (los PAT, por RUT, mientras esté cargada su cartola); «Ajustar a lo cobrado» pone el importe que se cobró y deja impago a quien no tuvo cobro.' : ' En el mes en curso el cruce mira el estado de hoy de cada suscripción (por correo, celular o RUT).') + ' La transferencia no tiene cruce automático.' + '</p></div>' +
      (sobran ? '<div class="card" style="margin-top:12px"><h3>' + (cerrado ? 'Cobros de Reveniu, Mercado Pago o Transdata que la lista del mes no explica' : 'Pagan en Reveniu o Mercado Pago y la lista no lo explica') + ' (' + val.sobrantes.length + ')</h3><div class="scroll" style="margin-top:8px"><table class="tabla" style="min-width:560px"><thead><tr><th>Persona</th><th>Pasarela</th><th>Plan</th><th class="num">Monto</th><th>Último cobro</th></tr></thead><tbody>' + sobran + '</tbody></table></div></div>' : '');
  }
  // Vinos del club de cada mes: costo por botella = neto + IVA 19% + ILA 20,5% (neto × 1,395)
  function admClubVinos(mesClub) {
    var a = S.adm, vinos = a.vinos || [], clave = function (v) { return v.anio + '-' + String(v.mes).padStart(2, '0'); };
    if (!vinos.length) return '';   // ponytail: sin vinos cargados tampoco se muestran las cajas
    var meses = []; vinos.forEach(function (v) { if (meses.indexOf(clave(v)) < 0) meses.push(clave(v)); }); meses.reverse();
    var mes = meses.indexOf(a.vinoMes) >= 0 ? a.vinoMes : meses.indexOf(mesClub) >= 0 ? mesClub : meses[0];
    var lista = vinos.filter(function (v) { return clave(v) === mes; }), tot = 0, falta = 0;
    var filas = lista.map(function (v) {
      var total = costoVino(v);
      if (total == null) falta++; else tot += total * (v.botellas || 0);
      var reparto = Object.keys(v.reparto || {}).map(function (k) { return k + ' ' + v.reparto[k]; }).join(' · ');
      var inp = function (k, w, rotulo, num) {
        return '<input' + (num ? ' class="nt-num" inputmode="numeric"' : '') + ' style="width:' + w + 'px;padding:6px 8px" data-cv="' + k + '" data-id="' + v.id + '" id="utwi-cv-' + k + '-' + v.id + '" value="' + esc(v[k] == null ? '' : v[k]) + '" placeholder="' + (num ? '—' : rotulo) + '" aria-label="' + rotulo + '">';
      };
      return '<tr><td>' + inp('vina', 130, 'Viña') + '<div style="margin-top:4px">' + inp('etiqueta', 190, 'Vino') + '</div>' + (reparto ? '<div class="mini" style="margin-top:4px;max-width:330px">Enviadas por plan: ' + esc(reparto) + '</div>' : '') + '</td><td>' + inp('categoria', 110, 'Línea') + '</td>' +
        '<td class="num">' + inp('botellas', 64, 'Botellas enviadas', 1) + '</td><td class="num">' + inp('compradas', 64, 'Botellas compradas', 1) + '</td><td class="num">' + inp('costo_neto', 84, 'Precio de compra', 1) + '<div style="margin-top:4px"><select style="width:auto;padding:4px 6px;font-size:12px" data-cv="impuestos" data-id="' + v.id + '" id="utwi-cv-impuestos-' + v.id + '" aria-label="Impuestos">' + IMPUESTOS_VINO.map(function (o) { return '<option value="' + o[0] + '"' + ((v.impuestos || 'iva_ila') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div></td><td class="num"><b>' + (total == null ? '—' : plata(total)) + '</b></td>' +
        '<td>' + inp('fuente', 190, 'De dónde sale el costo') + '</td></tr>';
    }).join('');
    var cj = cajasClub(admPlanilla(mesClub));
    var cajas = '<div class="card" style="margin-top:12px"><h3>Cajas de ' + mesLargo(mesClub) + ' · ' + plata(cj.total) + '</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:520px"><thead><tr><th>Plan</th><th class="num">Socios</th><th class="num">Botellas c/u</th><th>Cajas</th><th class="num">Costo</th></tr></thead><tbody>' +
      cj.planes.map(function (g) {
        return '<tr><td>' + esc(g.plan) + '</td><td class="num">' + g.socios + '</td><td class="num">' + g.botellas + '</td><td class="dim">' + (g.botellas === 4 ? '1 de 1 + 1 de 3' : g.botellas === 6 ? '2 de 3' : '1 de ' + g.botellas) + ' · ' + plata(CAJA[g.botellas]) + '</td><td class="num"><b>' + plata(g.cajas) + '</b></td></tr>';
      }).join('') + '<tr><td><b>Total</b></td><td class="num"><b>' + cj.socios + '</b></td><td class="num">' + cj.botellas + ' bot.</td><td></td><td class="num"><b>' + plata(cj.total) + '</b></td></tr></tbody></table></div>' +
      '<p class="ayuda">Caja de 1 botella $810, de 2 $1.166, de 3 $1.232. Enófilo (4) lleva una de 1 y una de 3; Sommelier (6), dos de 3. Cuenta a todos los de la lista del mes salvo los de baja o en pausa.' +
      (cj.sinPlan.length ? ' <b>Sin plan reconocido:</b> ' + esc(cj.sinPlan.join(', ')) + '.' : '') + '</p></div>';
    var endel = a.movs.filter(function (m) { return m.tipo === 'egreso' && /endelivery/i.test(m.contraparte || '') && String(m.fecha).slice(0, 7) === mesClub; });
    var dp = despachosClub(admPlanilla(mesClub), endel.length ? endel.reduce(function (t, m) { return t + Number(m.monto); }, 0) : null);
    var despachos = '<div class="card" style="margin-top:12px"><h3>Despachos de ' + mesLargo(mesClub) + ' · ' + plata(dp.total) + (dp.sinTarifa ? ' <span class="mini">(+ ' + dp.sinTarifa + ' envíos sin tarifa)</span>' : '') + '</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:480px"><thead><tr><th>Empresa</th><th class="num">Envíos</th><th class="num">Tarifa</th><th class="num">Costo</th></tr></thead><tbody>' +
      dp.empresas.map(function (g) {
        var real = /según (detalle|planilla)/.test(g.empresa);
        return '<tr><td>' + esc(g.empresa) + '</td><td class="num">' + g.envios + '</td><td class="num dim">' + (real ? 'cada envío' : g.tarifa == null ? 'sin tarifa' : plata(g.tarifa)) + '</td><td class="num"><b>' + (real || g.tarifa != null ? plata(g.costo) : '—') + '</b></td></tr>';
      }).join('') + (dp.armadoN ? '<tr><td>Armado de cajas en bodega <div class="mini">las que despacha otra empresa</div></td><td class="num">' + dp.armadoN + '</td><td class="num dim">' + plata(Math.round(dp.armado / dp.armadoN)) + '</td><td class="num"><b>' + plata(dp.armado) + '</b></td></tr>' : '') +
      '<tr><td><b>Total</b></td><td class="num"><b>' + dp.envios + '</b></td><td></td><td class="num"><b>' + plata(dp.total) + '</b></td></tr></tbody></table></div>' +
      (dp.detalle ? '<details style="margin-top:8px"><summary class="mini" style="cursor:pointer">Envíos de Blue Express de cada socio (' + dp.detalle.length + ')</summary><table class="tabla" style="margin-top:6px;min-width:420px"><tbody>' +
        dp.detalle.slice().sort(function (x, y) { return y.costo - x.costo; }).map(function (d) {
          return '<tr><td>' + esc(d.nombre || '') + '<div class="mini">' + esc([d.comuna, /blue/i.test(d.anotado) ? '' : 'en la planilla dice ' + d.anotado].filter(Boolean).join(' · ')) + '</div></td><td class="num"><b>' + plata(d.costo) + '</b></td></tr>';
        }).join('') + '</tbody></table></details>' : '') +
      '<p class="ayuda">Blue Express: lo que costó el envío de cada socio según el detalle que Blue manda con su factura (neto + IVA). La empresa del resto sale de la columna Despacho de la planilla de cada socio. Arturo Pérez: $1.000 si la dirección dice «emporio» y $4.000 el resto. Endelivery: su factura del mes completa (es solo del club), y la tarifa es esa factura dividida por sus envíos; si el mes no tiene factura queda sin tarifa. Santiago: hasta abril lo despachó Sur Llaima (planilla de Daniel Zepeda: $3.000 en general, $3.500 San Miguel, $4.000 La Cisterna) y desde mayo Lalogística de Eduardo ($3.500); los dos cobran $500 de armado por cada caja que despacha otra empresa, y el costo fijo mensual de bodega y operación ($230.000) va en Gastos operacionales. Sin planilla de Sur Llaima, sus envíos quedan sin tarifa; un socio de Blue sin envío en el detalle también.</p></div>';
    var rs = resultadoSocios(admPlanilla(mesClub), vinos.filter(function (v) { return clave(v) === mesClub; }), endel.length ? endel.reduce(function (t, m) { return t + Number(m.monto); }, 0) : null), T = rs.total;
    var porSocio = !rs.filas.length ? '' : '<div class="card" style="margin-top:12px"><h3>Resultado por socio · ' + mesLargo(mesClub) + '</h3>' +
      '<div class="grid g4" style="margin-top:10px">' + kpi(plata(T.pagado), 'pagaron los socios') + kpi(plata(T.costo), 'costo total (vinos, cajas, envíos y armado)') +
      kpi(platas(T.resultado), 'resultado del mes') + kpi(T.pagado ? Math.round(T.resultado / T.pagado * 100) + '%' : '—', 'margen') + '</div>' +
      '<div class="scroll" style="max-height:520px;margin-top:10px"><table class="tabla" style="min-width:980px"><thead><tr><th>Socio</th><th>Plan</th><th class="num">Pagó</th><th class="num">Vinos</th><th class="num">Caja</th><th class="num">Envío</th><th class="num">Armado</th><th class="num">Costo</th><th class="num">Resultado</th></tr></thead><tbody>' +
      rs.filas.map(function (x) {
        var c = function (v) { return '<td class="num">' + (v == null ? '<span class="mini">—</span>' : plata(v)) + '</td>'; };
        return '<tr><td><b>' + esc(x.nombre || '') + '</b><div class="mini">' + esc([x.despacho, x.estado && x.estado !== 'al_dia' ? x.estado : '', x.falta.join(', ')].filter(Boolean).join(' · ')) + '</div></td><td>' + esc(x.plan || '—') + '</td>' +
          c(x.pagado) + c(x.vinos) + c(x.caja) + c(x.envio) + c(x.armado || 0) + c(x.costo) + '<td class="num"><b>' + platas(x.resultado) + '</b></td></tr>';
      }).join('') +
      '<tr><td colspan="2"><b>Total (' + rs.filas.length + ' socios)</b></td><td class="num"><b>' + plata(T.pagado) + '</b></td><td class="num">' + plata(T.vinos) + '</td><td class="num">' + plata(T.caja) + '</td><td class="num">' + plata(T.envio) + '</td><td class="num">' + plata(T.armado) + '</td><td class="num"><b>' + plata(T.costo) + '</b></td><td class="num"><b>' + platas(T.resultado) + '</b></td></tr></tbody></table></div>' +
      '<p class="ayuda">Pagó: el importe de la planilla del mes (0 si quedó impago). Vinos: una botella de cada vino que recibió su plan, a costo final. Caja: según las botellas del plan. Envío: el de esa persona (Blue según el detalle de la factura, Santiago según la planilla de logística, Arturo Pérez $4.000 o $1.000 al Emporio, Endelivery su factura del mes repartida). Armado: $500 si su caja la despacha otra empresa. Ordenado del peor al mejor resultado.' +
      (T.faltan ? ' <b>' + T.faltan + ' socios tienen algún costo pendiente</b> (se indica bajo el nombre): su resultado se verá mejor de lo real hasta completarlo.' : '') + ' No incluye la bodega ni los otros gastos fijos.</p></div>';
    var pl = planesDelMes(lista);
    var porPlan = !pl.length ? '' : '<div class="card" style="margin-top:12px"><h3>Qué recibió cada plan · ' + mesLargo(mes) + '</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:720px"><thead><tr><th>Plan</th><th>Vinos que recibió</th><th class="num">Vinos (costo final)</th><th class="num">Caja</th><th class="num">Costo por suscripción</th></tr></thead><tbody>' +
      pl.map(function (g) {
        return '<tr><td><b>' + esc(g.plan) + '</b></td><td>' + g.vinos.map(function (x) { return esc(x.nombre) + ' <span class="mini">(' + x.botellas + ' bot. · ' + (x.costo == null ? 'sin costo' : plata(x.costo)) + ')</span>'; }).join('<br>') + '</td>' +
          '<td class="num">' + plata(g.costo) + (g.sinCosto ? '<div class="mini">faltan ' + g.sinCosto + '</div>' : '') + '</td><td class="num">' + plata(g.caja) + '</td><td class="num"><b>' + plata(g.costo + g.caja) + '</b></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="ayuda">Sale del cuadro «Distribución mensual» de la pestaña del mes: el número entre paréntesis es el total de botellas de ese vino que se mandaron a ese plan. Costo por suscripción = una botella de cada vino del plan + su caja (sin despacho).</p></div>';
    return porSocio + cajas + despachos + porPlan + '<div class="card" style="margin-top:12px"><div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap"><h3 style="margin:0">Vinos del club</h3>' +
      '<select id="utwi-cv-mes" style="width:auto;margin-left:auto" aria-label="Mes de los vinos">' + meses.map(function (m) { return '<option value="' + m + '"' + (m === mes ? ' selected' : '') + '>' + mesLargo(m) + '</option>'; }).join('') + '</select></div>' +
      '<div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:840px"><thead><tr><th>Viña y vino</th><th>Línea</th><th class="num">Enviadas</th><th class="num">Compradas</th><th class="num">Precio de compra</th><th class="num">Costo final</th><th>De dónde sale el costo</th></tr></thead><tbody>' + filas +
      '<tr><td colspan="5"><b>Costo de las botellas enviadas en el mes</b>' + (falta ? ' <span class="mini">(faltan ' + falta + ' costos)</span>' : '') + '</td><td class="num"><b>' + plata(tot) + '</b></td><td></td></tr></tbody></table></div>' +
      '<p class="ayuda">Costo final: «+ IVA + ILA» = precio × 1,395; «+ solo IVA» = × 1,19; «En negro» = el precio ya es el final. Enviadas: el cuadro «Distribución mensual» de la pestaña del mes en la planilla de socios (cuántas fueron a cada plan); compradas: la fila de abajo de ese cuadro o la factura. Diciembre todavía no tiene cuadro: ahí van las compradas. Todo se puede corregir aquí mismo (viña, vino, línea, botellas, neto y de dónde sale el costo) y se guarda solo.</p></div>';
  }
  function conectarClub() {
    var a = S.adm;
    if ($('utwi-cv-mes')) $('utwi-cv-mes').onchange = function () { a.vinoMes = this.value; pintar(); };
    cada('[data-cv]', function (el) {
      el.onchange = function () {
        var v = (a.vinos || []).filter(function (x) { return String(x.id) === el.getAttribute('data-id'); })[0], k = el.getAttribute('data-cv'), cambio = {};
        if (!v) return;
        var num = k === 'botellas' || k === 'compradas' || k === 'costo_neto';
        cambio[k] = el.value.trim() === '' ? null : num ? soloNumero(el.value) : el.value.trim();
        if (k === 'costo_neto' && cambio[k] != null && !v.fuente) cambio.fuente = 'Ingresado a mano';
        sb.from('adm_club_vinos').update(cambio).eq('id', v.id).then(function (r) {
          if (r.error) return aviso('No se pudo guardar: ' + r.error.message, 'err');
          Object.assign(v, cambio); S.msj = ''; pintar();
        });
      };
    });
    if (!$('utwi-cs-mes')) return;
    var fila = function (id) { return a.club.filter(function (p) { return String(p.id) === String(id); })[0]; };
    var recalcular = function () {   // el club entra al flujo desde la planilla: se rehace al cambiar algo
      a.movs = a.movs.filter(function (m) { return m.origen !== 'club'; }).concat(clubMovs(a.club));
    };
    $('utwi-cs-mes').onchange = function () { a.clubMes = this.value; a.socioNuevo = null; pintar(); };
    $('utwi-cs-ver').onchange = function () { a.clubVer = this.value; pintar(); };
    cada('[data-cs]', function (el) {
      el.onchange = function () {
        var p = fila(el.getAttribute('data-id')), k = el.getAttribute('data-cs'); if (!p) return;
        var v = k === 'importe' ? soloNumero(el.value) : (el.value.trim() || null), cambio = {}; cambio[k] = v;
        sb.from('adm_club_socios').update(cambio).eq('id', p.id).then(function (r) {
          if (r.error) return aviso('No se pudo guardar: ' + r.error.message, 'err');
          p[k] = v; recalcular(); S.msj = ''; pintar();
        });
      };
    });
    cada('[data-cs-borrar]', function (b) {
      b.onclick = function () {
        var p = fila(b.getAttribute('data-cs-borrar'));
        if (!p || !window.confirm('¿Quitar a ' + (p.nombre || 'este socio') + ' de la lista de ' + mesLargo(p.mes) + '? Si se dio de baja, mejor márcalo «Dio de baja este mes».')) return;
        sb.from('adm_club_socios').delete().eq('id', p.id).then(function (r) {
          if (r.error) return aviso('No se pudo quitar: ' + r.error.message, 'err');
          a.club = a.club.filter(function (x) { return x.id !== p.id; }); recalcular(); aviso('Quitado de ' + mesLargo(p.mes) + '.');
        });
      };
    });
    $('utwi-cs-nuevo').onclick = function () { a.socioNuevo = a.socioNuevo ? null : {}; pintar(); };
    cada('[data-adm-n]', function (i) { i[i.tagName === 'SELECT' ? 'onchange' : 'oninput'] = function () { a.socioNuevo[i.getAttribute('data-adm-n')] = i.value; }; });
    if ($('utwi-cs-cancelar')) $('utwi-cs-cancelar').onclick = function () { a.socioNuevo = null; pintar(); };
    if ($('utwi-cs-crear')) $('utwi-cs-crear').onclick = function () {
      var n = a.socioNuevo, t = function (k) { return (n[k] || '').trim() || null; };
      if (!t('nombre')) return aviso('Falta el nombre del socio.', 'err');
      S.ocupado = true; pintar();
      sb.from('adm_club_socios').insert({ mes: a.clubMes, nombre: t('nombre'), plan: t('plan'), importe: soloNumero(n.importe), modo_pago: t('modo_pago'), email: t('email'), celular: t('celular'), comuna: t('comuna'), nota: t('nota'), estado: 'nuevo' })
        .then(function (r) {
          S.ocupado = false;
          if (r.error) return aviso('No se pudo agregar: ' + r.error.message, 'err');
          a.socioNuevo = null; aviso('Socio agregado a ' + mesLargo(a.clubMes) + '.'); cargarAdmin();
        });
    };
    if ($('utwi-cs-ajustar')) $('utwi-cs-ajustar').onclick = function () {
      var mes = a.clubMes, lista = ajustesDelMes(validarMes(admPlanilla(mes), a.membresias, a.cobros, mes).filas);
      var nImp = lista.filter(function (x) { return x.tipo === 'importe'; }).length, nSin = lista.length - nImp;
      if (!lista.length || !window.confirm(mesLargo(mes) + ': ' + nImp + ' importe(s) pasan a lo que cobró la pasarela y ' + nSin + ' socio(s) sin cobro quedan como impagos. Cada cambio deja una nota. ¿Seguir?')) return;
      S.ocupado = true; pintar();
      var uno = function (i) {   // de a uno: son pocos y así un error no deja la mitad a ciegas
        if (i >= lista.length) { S.ocupado = false; aviso(mesLargo(mes) + ' ajustado: ' + nImp + ' importes y ' + nSin + ' impagos.'); return cargarAdmin(); }
        return sb.from('adm_club_socios').update(lista[i].cambio).eq('id', lista[i].id).then(function (r) {
          if (r.error) { S.ocupado = false; aviso('Se detuvo en el cambio ' + (i + 1) + ' de ' + lista.length + ': ' + r.error.message, 'err'); return cargarAdmin(); }
          return uno(i + 1);
        });
      };
      uno(0);
    };
    $('utwi-cs-preparar').onclick = function () {
      var desde = admMesesClub()[0], sig = siguienteMes(desde), filas = copiaMes(admPlanilla(desde), sig);
      if (!window.confirm('Se va a crear la lista de ' + mesLargo(sig) + ' con los ' + filas.length + ' socios de ' + mesLargo(desde) + ' que no se dieron de baja. ¿Seguir?')) return;
      S.ocupado = true; pintar();
      sb.from('adm_club_socios').insert(filas).then(function (r) {
        S.ocupado = false;
        if (r.error) return aviso('No se pudo preparar el mes: ' + r.error.message, 'err');
        a.clubMes = sig; aviso('Lista de ' + mesLargo(sig) + ' creada con ' + filas.length + ' socios.'); cargarAdmin();
      });
    };
  }

  // Sin planilla cargada: lo que dicen las pasarelas (CRM)
  function admClubCrm(hoy) {
    var a = S.adm, rc = resumenClub(a.socios), porMes = {};
    var meses = mesesHasta(hoy.slice(0, 7), 6);
    meses.forEach(function (m) { porMes[m] = { altas: 0, bajas: 0 }; });
    a.eventos.forEach(function (e) {
      var p = porMes[String(e.fecha).slice(0, 7)]; if (!p) return;
      if (e.a === 'baja') p.bajas++; else if (e.a === 'al_dia' && (!e.de || e.de === 'baja')) p.altas++;
    });
    var reparto = function (lista) {
      return lista.map(function (p) { return '<div class="dato"><span>' + esc(p.nombre) + ' <span class="mini">· ' + p.n + ' socio' + (p.n === 1 ? '' : 's') + '</span></span><b>' + plata(p.monto) + '</b></div>'; }).join('') || '<p class="mini">Sin socios al día.</p>';
    };
    var activos = rc.activos.map(function (c) {
      return '<tr><td><b>' + esc(c.nombre || c.email || 'Sin nombre') + '</b><div class="mini">' + esc(c.comuna || '') + '</div></td><td>' + esc(c.club_plan || '—') + '</td>' +
        '<td class="num">' + (c.club_monto ? plata(c.club_monto) : '—') + '</td><td class="dim">' + esc(c.club_canal || '') + '</td>' +
        '<td class="dim" style="white-space:nowrap">' + fechaCorta(c.club_alta) + '</td><td class="dim" style="white-space:nowrap">' + fechaCorta(c.club_ultimo_pago) + '</td></tr>';
    }).join('');
    return '<div class="grid g4">' +
      kpi(rc.al_dia, 'socios al día') + kpi(plata(rc.cuota), 'cuotas al mes') +
      kpi(rc.al_dia ? plata(rc.cuota / rc.al_dia) : '—', 'cuota promedio') +
      kpi(rc.moroso + ' · ' + rc.inactivo + ' · ' + rc.baja, 'morosos · inactivos · bajas') + '</div>' +
      '<div class="grid g3" style="margin-top:12px">' +
      '<div class="card"><h3>Por plan</h3>' + reparto(rc.planes) + '</div>' +
      '<div class="card"><h3>Por medio de cobro</h3>' + reparto(rc.canales) + '</div>' +
      '<div class="card"><h3>Altas y bajas</h3>' + meses.slice().reverse().map(function (m) {
        return '<div class="dato"><span>' + mesCorto(m) + '</span><span><span class="pill ok">+' + porMes[m].altas + '</span> <span class="pill gris">−' + porMes[m].bajas + '</span></span></div>';
      }).join('') + '</div></div>' +
      '<div class="card" style="margin-top:12px"><h3>Socios activos (' + rc.al_dia + ')</h3><div class="scroll" style="margin-top:8px"><table class="tabla" style="min-width:640px"><thead><tr><th>Socio</th><th>Plan</th><th class="num">Cuota</th><th>Cobro</th><th>Alta</th><th>Último pago</th></tr></thead><tbody>' +
      (activos || '<tr><td colspan="6" class="dim" style="padding:16px">Sin socios al día.</td></tr>') + '</tbody></table></div>' +
      '<p class="ayuda">Son los mismos datos del club que usa Contactos; se actualizan solos todos los días a las 6:30.</p></div>';
  }

  function admVentas(hoy) {
    var a = S.adm, v = a.v, vm = ventasPorMes(a.movs, hoy.slice(0, 7), 12), tot = { web: 0, club: 0, manual: 0, total: 0 };
    var form = '<div class="card"><h3>Agregar venta manual</h3><div class="grid g4" style="margin-top:10px">' +
      admCampo('Fecha', admInput('v', 'fecha', v.fecha || hoy, 'type="date"')) +
      admCampo('Cliente', admInput('v', 'contraparte', v.contraparte, 'placeholder="Nombre o empresa"')) +
      admCampo('Monto total ($)', admInput('v', 'monto', v.monto, 'inputmode="numeric" placeholder="0"')) +
      admCampo('Medio de pago', admSelect('v', 'medio', v.medio, ['Transferencia', 'Efectivo', 'Tarjeta', 'Otro'])) +
      '</div><div class="grid g2" style="margin-top:10px">' +
      admCampo('Qué se vendió', admInput('v', 'detalle', v.detalle, 'placeholder="6 Muelle Oculto Gran Reserva Carmenere"')) +
      admCampo('N° de boleta o factura', admInput('v', 'documento', v.documento, 'placeholder="Opcional"')) +
      '</div><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:12px">' +
      '<label style="display:flex;gap:7px;align-items:center"><input type="checkbox" style="width:16px;height:16px" data-adm-v="porcobrar" id="utwi-adm-v-porcobrar"' + (v.porcobrar ? ' checked' : '') + '> Todavía no la pagan (queda por cobrar)</label>' +
      '<button class="btn" id="utwi-adm-venta" style="margin-left:auto"' + (S.ocupado ? ' disabled' : '') + '>Agregar venta</button></div></div>';
    var filas = vm.slice().reverse().map(function (f) {
      ['web', 'club', 'manual', 'total'].forEach(function (k) { tot[k] += f[k]; });
      return '<tr><td style="white-space:nowrap">' + mesCorto(f.mes) + '</td><td class="num">' + (f.web ? plata(f.web) : '—') + '</td><td class="num">' + (f.club ? plata(f.club) : '—') + '</td>' +
        '<td class="num">' + (f.manual ? plata(f.manual) : '—') + '</td><td class="num"><b>' + plata(f.total) + '</b></td></tr>';
    }).join('');
    var manuales = a.movs.filter(function (m) { return m.categoria === 'Venta manual'; })
      .sort(function (x, y) { return x.fecha < y.fecha ? 1 : x.fecha > y.fecha ? -1 : y.id - x.id; }).slice(0, 30).map(function (m) {
        return '<tr><td style="white-space:nowrap">' + fechaCorta(m.fecha) + '</td><td>' + admQuien(m) + '</td><td class="dim">' + esc(m.medio || '') + '</td>' +
          '<td>' + (m.pagado_en ? '<span class="pill ok">Pagada</span>' : '<span class="pill warn">Por cobrar</span>') + '</td><td class="num"><b>' + plata(m.monto) + '</b></td>' +
          '<td style="text-align:right;white-space:nowrap">' + (m.pagado_en ? '' : '<button class="btn mini" data-adm-pagar="' + m.id + '">Cobrada</button> ') +
          '<button class="btn sec mini" data-adm-borrar="' + m.id + '" aria-label="Borrar">×</button></td></tr>';
      }).join('') || '<tr><td colspan="6" class="dim" style="padding:16px">Todavía no hay ventas manuales.</td></tr>';
    return form + '<div class="card" style="margin-top:12px"><h3>Ventas manuales</h3><div class="scroll" style="margin-top:8px"><table class="tabla" style="min-width:520px"><tbody>' + manuales + '</tbody></table></div></div>' +
      '<div class="card" style="margin-top:12px"><h3>Ventas por mes · 12 meses</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla"><thead><tr><th>Mes</th><th class="num">Web</th><th class="num">Club</th><th class="num">Manual</th><th class="num">Total</th></tr></thead><tbody>' + filas +
      '<tr><td><b>Total</b></td><td class="num"><b>' + plata(tot.web) + '</b></td><td class="num"><b>' + plata(tot.club) + '</b></td><td class="num"><b>' + plata(tot.manual) + '</b></td><td class="num"><b>' + plata(tot.total) + '</b></td></tr></tbody></table></div>' +
      '<p class="ayuda"><b>Web</b>: pedidos pagados de uptowine.cl (se traen solos cada mañana; «Traer ventas web» lo hace al instante). <b>Club</b>: lo que pagan los socios de la lista de cada mes (Club de amigos). <b>Manual</b>: las que se anotan aquí. El Emporio es un negocio aparte y tiene su propia pestaña.</p></div>';
  }

  // El Emporio aparte: sus ventas no son de Up to Wine; a Up to Wine le entra el costo de los vinos.
  function admEmporio(hoy) {
    var porMes = {}, tot = { bot: 0, vv: 0, cv: 0, vd: 0, su: 0 };
    S.adm.emporio.forEach(function (e) { porMes[e.mes] = e; });
    var n = function (e, k) { return e ? Number(e[k]) || 0 : 0; };
    var act = porMes[hoy.slice(0, 7)];
    var filas = mesesHasta(hoy.slice(0, 7), 12).reverse().map(function (m) {
      var e = porMes[m];
      if (!e) return '<tr><td style="white-space:nowrap">' + mesCorto(m) + '</td><td colspan="7" class="mini">sin datos</td></tr>';
      tot.bot += n(e, 'botellas'); tot.vv += n(e, 'ventas_vinos'); tot.cv += n(e, 'costo_vinos'); tot.vd += n(e, 'ventas_delicias'); tot.su += n(e, 'sueldos') + n(e, 'imposiciones');
      return '<tr><td style="white-space:nowrap">' + mesCorto(m) + '</td><td class="num dim">' + n(e, 'botellas') + '</td><td class="num">' + plata(n(e, 'ventas_vinos')) + '</td>' +
        '<td class="num"><b>' + plata(n(e, 'costo_vinos')) + '</b></td><td class="num dim">' + plata(n(e, 'ventas_vinos') - n(e, 'costo_vinos')) + '</td>' +
        '<td class="num dim">' + plata(n(e, 'ventas_delicias')) + '</td><td class="num">' + plata(n(e, 'ventas_vinos') + n(e, 'ventas_delicias')) + '</td><td class="num">' + (n(e, 'sueldos') + n(e, 'imposiciones') ? plata(n(e, 'sueldos') + n(e, 'imposiciones')) : '—') + '</td></tr>';
    }).join('');
    return '<div class="grid g4">' +
      kpi(plata(n(act, 'costo_vinos')), 'entra a Up to Wine en ' + MESES[Number(hoy.slice(5, 7)) - 1] + ' (costo de los vinos vendidos)') +
      kpi(plata(n(act, 'ventas_vinos')), 'ventas de vinos del Emporio en el mes') +
      kpi(plata(n(act, 'ventas_delicias')), 'ventas de delicias en el mes') +
      kpi(act && act.actualizado ? fechaCorta(String(act.actualizado).slice(0, 10)) : '—', 'última lectura de la planilla') + '</div>' +
      '<div class="card" style="margin-top:12px"><h3>Emporio · 12 meses</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:880px"><thead><tr><th>Mes</th><th class="num">Unidades</th><th class="num">Ventas vinos</th>' +
      '<th class="num">Costo vinos → Up to Wine</th><th class="num">Margen vinos</th><th class="num">Ventas delicias</th><th class="num">Total Emporio</th><th class="num">Sueldos e imposiciones del Emporio</th></tr></thead><tbody>' + filas +
      '<tr><td><b>Total</b></td><td class="num">' + tot.bot + '</td><td class="num"><b>' + plata(tot.vv) + '</b></td><td class="num"><b>' + plata(tot.cv) + '</b></td><td class="num">' + plata(tot.vv - tot.cv) + '</td>' +
      '<td class="num">' + plata(tot.vd) + '</td><td class="num"><b>' + plata(tot.vv + tot.vd) + '</b></td><td class="num">' + plata(tot.su) + '</td></tr></tbody></table></div>' +
      '<p class="ayuda">El Emporio es un negocio aparte. A Up to Wine le entra solo el <b>costo de los vinos</b> vendidos ahí: es la columna «Emporio» del flujo de caja. Las ventas del Emporio y las delicias no se suman a las ventas de Up to Wine. ' +
      'Los datos salen de la planilla «Emporio 2026» (columnas COSTOS y VENTAS de cada mes); un vino sin costo anotado en la planilla suma $0 al costo. <b>Sueldos e imposiciones del Emporio</b> es la parte del sueldo y de las imposiciones que paga el Emporio: no es gasto de Up to Wine y no entra a su flujo de caja.</p></div>';
  }

  function admPrecios() {
    var gs = preciosPorVino(S.adm.precios || []);
    if (!gs.length) return '<div class="card"><p class="dim">Todavía no hay precios cargados.</p></div>';
    var docs = {}; (S.adm.precios || []).forEach(function (l) { docs[l.documento] = l.fecha; });
    var ult = Object.keys(docs).map(function (k) { return docs[k]; }).sort().pop();
    var fila = function (x, n) {
      var u = x.ultima, rango = x.min === x.max ? '' : '<div class="mini">entre ' + plata(x.min) + ' y ' + plata(x.max) + '</div>';
      var hist = x.compras.map(function (l) {
        return '<tr><td style="white-space:nowrap">' + fechaCorta(l.fecha) + '</td><td>' + esc(l.proveedor || '') + '<div class="mini">Factura ' + esc(l.folio || '') + '</div></td><td>' + esc(l.descripcion || '') + '</td>' +
          '<td class="num">' + (Number(l.cantidad) || '') + '</td><td class="num">' + plata(Number(l.neto_u)) + (Number(l.dcto) ? '<div class="mini">−' + Number(l.dcto) + '%</div>' : '') + '</td>' +
          '<td class="num">' + plata(Number(l.bruto_u)) + (Number(l.ila) ? '' : '<div class="mini">sin ILA</div>') + '</td></tr>';
      }).join('');
      var q = esc((x.nombre + ' ' + (x.vina || '') + ' ' + x.compras.map(function (l) { return l.descripcion + ' ' + l.proveedor; }).join(' ')).toLowerCase());
      return '<tr data-precio="' + q + '"><td><button data-precio-ver="' + n + '" aria-expanded="false" style="all:unset;cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px"><b>' + esc(x.nombre) + '</b></button> <span class="mini">' + esc(x.vina || '') + (x.enPlanilla ? '' : ' · no está en la planilla') + '</span></td>' +
        '<td style="white-space:nowrap">' + fechaCorta(u.fecha) + '</td><td class="num"><b>' + plata(Number(u.neto_u)) + '</b>' + rango + '</td><td class="num"><b>' + plata(Number(u.bruto_u)) + '</b></td><td class="num">' + x.compras.length + '</td><td class="num">' + x.botellas + '</td></tr>' +
        '<tr data-precio="' + q + '" data-precio-hist="' + n + '" hidden><td colspan="6" style="background:var(--suave,#faf7f5)"><table class="tabla"><thead><tr><th>Fecha</th><th>Proveedor</th><th>Como dice la factura</th><th class="num">Botellas</th><th class="num">Neto</th><th class="num">Bruto</th></tr></thead><tbody>' + hist + '</tbody></table></td></tr>';
    };
    var enPl = gs.filter(function (x) { return x.enPlanilla; });
    return '<div class="grid g4">' + kpi(enPl.length, 'vinos de la planilla con precio de compra') + kpi(gs.length - enPl.length, 'otros productos comprados (fuera de la planilla)') +
      kpi(Object.keys(docs).length, 'facturas leídas') + kpi(fechaCorta(ult), 'última factura') + '</div>' +
      '<div class="card" style="margin-top:12px"><input id="utwi-precios-busca" placeholder="Buscar vino, viña o proveedor…" aria-label="Buscar vino, viña o proveedor" style="max-width:420px">' +
      '<div class="scroll" style="max-height:none;margin-top:10px"><table class="tabla" style="min-width:860px"><thead><tr><th>Vino (toca para ver cada compra)</th><th>Última compra</th><th class="num">Neto por botella</th><th class="num">Bruto (+ ILA + IVA)</th><th class="num">Compras</th><th class="num">Botellas</th></tr></thead><tbody>' +
      gs.map(fila).join('') + '</tbody></table></div>' +
      '<p class="ayuda">Sale de las facturas de compra recibidas en el SII. <b>Neto</b>: el valor de la línea dividido por las botellas, ya con el descuento de la línea y el de la factura. <b>Bruto</b>: neto + IVA 19% + el ILA que trae la línea (20,5% en los vinos), o sea neto × 1,395; si la factura no cobró ILA dice «sin ILA» y el bruto es neto × 1,19. ' +
      'Primero van los vinos de la planilla «Pedidos 2026»; después lo que se compró y ya no está en la planilla, con el nombre como viene en la factura.</p></div>';
  }

  function admStock() {
    var s = stockValorizado(S.adm.stock || []), t = s.total;
    if (!s.filas.length) return '<div class="card"><p class="dim">Todavía no hay una copia del stock.</p><button class="btn" id="utwi-stock-copiar"' + (S.ocupado ? ' disabled' : '') + '>Copiar stock de la planilla</button></div>';
    var fila = function (x) {
      var precio = x.precio == null ? '<span class="pill warn">sin precio</span>'
        : plata(x.precio) + (!x.enWeb ? '<div class="mini">de la planilla</div>' : x.precioPlanilla && x.precioPlanilla !== x.precio ? '<div class="mini">planilla ' + plata(x.precioPlanilla) + '</div>' : '');
      var nota = x.fuente ? '<div class="mini" style="white-space:normal;max-width:150px;margin-left:auto">' + esc(x.fuente) + (x.costoNeto != null && x.costoNeto !== x.costo ? ' · neto ' + plata(x.costoNeto) : '') + '</div>' : '';
      var hay = x.existencia > 0;
      return '<tr data-stock="' + esc((x.vino + ' ' + (x.vina || '')).toLowerCase()) + '"><td><b>' + esc(x.vino) + '</b> <span class="mini">' + esc([x.vina, x.anada].filter(Boolean).join(' · ')) + '</span></td>' +
        '<td class="num">' + (hay ? x.existencia : '<span class="neg">' + x.existencia + '</span>') + '</td>' +
        '<td class="num"><input class="nt-num" inputmode="numeric" style="width:96px;padding:6px 8px" data-stock-costo="' + x.id + '" id="utwi-stock-costo-' + x.id + '" aria-label="Costo por unidad de ' + esc(x.vino) + '" placeholder="sin costo" value="' + (x.costo == null ? '' : x.costo) + '">' + nota + '</td>' +
        '<td class="num">' + (hay && x.costoTotal != null ? plata(x.costoTotal) : '—') + '</td><td class="num">' + precio + '</td>' +
        '<td class="num">' + (hay && x.venta != null ? plata(x.venta) : '—') + '</td><td class="num">' + (hay && x.margen != null ? platas(x.margen) : '—') + '</td></tr>';
    };
    var tabla = function (tipo, titulo, unidad) {
      var g = s[tipo], fs = s.filas.filter(function (x) { return x.tipo === tipo; });
      if (!fs.length) return '';
      return '<div class="card" style="margin-top:12px"><h3>' + titulo + '</h3><div class="scroll" style="max-height:none;margin-top:8px"><table class="tabla" style="min-width:880px"><thead><tr><th style="width:34%">' + (tipo === 'vino' ? 'Vino' : 'Producto') + '</th><th class="num" style="width:9%">Existencia</th>' +
        '<th class="num">Costo por unidad</th><th class="num">Costo total</th><th class="num">Precio de venta</th><th class="num">Venta potencial</th><th class="num">Margen</th></tr></thead><tbody>' + fs.map(fila).join('') +
        '<tr style="font-weight:700"><td>Total ' + titulo.toLowerCase() + '</td><td class="num">' + g.unidades + ' ' + unidad + '</td><td class="num"></td><td class="num">' + plata(g.costo) + '</td><td class="num"></td><td class="num">' + plata(g.venta) + '</td><td class="num">' + platas(g.margen) + '</td></tr>' +
        '</tbody></table></div>' + (g.sinCosto ? '<p class="ayuda"><span class="pill warn">Faltan costos</span> ' + g.sinCosto + ' producto' + (g.sinCosto > 1 ? 's' : '') + ' (' + g.sinCostoU + ' ' + unidad + ') no tienen costo: el costo total y el margen de arriba no los incluyen. Anótalo en su casilla y se guarda solo.</p>' : '') + '</div>';
    };
    return '<div class="grid g4">' + kpi(s.vino.unidades, 'botellas de vino en stock' + (s.accesorio.unidades ? ' · ' + s.accesorio.unidades + ' accesorios' : '')) +
      kpi(plata(t.costo), 'costo del stock, con impuestos' + (t.sinCosto ? ' · faltan ' + t.sinCosto + ' productos' : '')) +
      kpi(plata(t.venta), 'venta potencial a precio de lista') + kpi(platas(t.margen), 'margen de lo que ya tiene costo') + '</div>' +
      '<div class="card" style="margin-top:12px"><p style="margin:0 0 10px">Copia de la Existencia de la planilla «Pedidos 2026» tomada el <b>' + fechaCorta(s.fecha) + '</b>. No se actualiza sola: el botón trae la existencia de este momento y conserva los costos que anotaste.</p>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><button class="btn" id="utwi-stock-copiar"' + (S.ocupado ? ' disabled' : '') + '>Copiar stock de la planilla</button>' +
      '<input id="utwi-stock-busca" placeholder="Buscar vino o viña…" aria-label="Buscar vino o viña" style="max-width:420px"></div></div>' +
      tabla('vino', 'Vinos', 'botellas') + tabla('accesorio', 'Accesorios', 'unidades') +
      '<div class="card" style="margin-top:12px"><p class="ayuda" style="margin:0"><b>Costo por unidad</b>: lo que costó la botella con impuestos (neto + ILA + IVA), tomado de la última factura de compra de ese vino; debajo va la factura y el neto. Si el vino no tiene factura, la casilla está vacía: escribe ahí lo que te cuesta la unidad y queda como «Anotado a mano». ' +
      '<b>Precio de venta</b>: el de la tienda web; si el producto no está en la web, el de la columna PRECIO de la planilla (cuando los dos existen y no coinciden, el de la planilla va debajo). <b>Venta potencial</b>: existencia × precio de venta, con IVA. ' +
      '<b>Margen</b>: venta potencial menos costo, solo donde hay costo y precio. Las existencias en negativo (ventas anotadas sin stock) aparecen en rojo y no suman.</p></div>';
  }

  // Vendedores: anotar cada venta a su nombre, ver qué pagó cada cliente y pagar el saldo
  function admCuentasVend(hoy) {
    var d = S.adm.vend, nombres = {}, desde = d.ventas.reduce(function (m, v) { return v.fecha.slice(0, 7) < m ? v.fecha.slice(0, 7) : m; }, hoy.slice(0, 7));
    d.ventas.concat(d.pagos.map(function (m) { return { vendedor: m.contraparte }; })).forEach(function (v) { var k = sinTilde(v.vendedor); if (k && !nombres[k]) nombres[k] = v.vendedor; });
    var pagos = pagosDelClub(S.adm.club, S.adm.membresias, S.adm.cobros, hoy.slice(0, 7), desde);
    return Object.keys(nombres).sort().map(function (k) { return cuentaVendedor(nombres[k], d.ventas, pagos, d.reglas, d.pagos); });
  }
  function textoVendedor(c, hoy) {   // el detalle que se le manda al vendedor
    var l = ['*Comisiones de ' + c.vendedor + '* al ' + fechaCorta(hoy)];
    Object.keys(c.meses).sort().slice(-3).forEach(function (m) {
      l.push('', '*' + mesLargo(m) + ': ' + plata(c.meses[m].total) + '*');
      c.meses[m].lineas.forEach(function (x) { l.push('• ' + x.texto + ': ' + plata(x.monto)); });
    });
    var falta = c.filas.filter(function (x) { return x.falta; });
    if (falta.length) l.push('', '*Por confirmar*', falta.map(function (x) { return '• ' + x.cliente + ' (' + x.plan + ')'; }).join('\n'));
    l.push('', 'Ganado en total: ' + plata(c.ganado), 'Ya pagado: ' + plata(c.pagado), '*Saldo: ' + (c.saldo < 0 ? '−' : '') + plata(Math.abs(c.saldo)) + '*');
    return l.join('\n');
  }
  function admVendedores(hoy) {
    var a = S.adm, d = a.vend, n = a.vd = a.vd || { tipo: 'mensual' };
    if (!d || d.error) return '<div class="card"><p>No se pudieron leer las comisiones' + (d ? ': ' + esc(d.error) : '') + '. Toca «Actualizar» para probar de nuevo.</p></div>';
    var vino = n.tipo === 'vino', com = vino ? comisionVino(d.reglas, soloNumero(n.monto), soloNumero(n.descuento)) : n.plan ? comisionPlan(d.reglas, n.plan, n.tipo) : 0;
    var cuentas = admCuentasVend(hoy);
    var form = '<div class="card"><h3>Anotar una venta</h3><div class="grid g4" style="margin-top:10px">' +
      admCampo('Vendedor', admInput('vd', 'vendedor', n.vendedor, 'list="utwi-vd-nombres" autocomplete="off"')) + '<datalist id="utwi-vd-nombres">' + cuentas.map(function (c) { return c.vendedor; }).concat((d.vendedores || []).map(function (v) { return v.nombre; })).filter(function (x, i, l) { return l.indexOf(x) === i; }).map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
      admCampo('Qué vendió', admSelect('vd', 'tipo', n.tipo, [['mensual', 'Club, plan mensual'], ['anual', 'Club, plan anual'], ['vino', 'Vinos']])) +
      admCampo('Fecha', admInput('vd', 'fecha', n.fecha || hoy, 'type="date"')) + admCampo('Cliente', admInput('vd', 'cliente', n.cliente, 'placeholder="Nombre y apellido"')) +
      '</div><div class="grid g4" style="margin-top:10px">' +
      admCampo('RUT', admInput('vd', 'rut', n.rut)) + admCampo('Celular', admInput('vd', 'celular', n.celular, 'inputmode="tel"')) + admCampo('Correo', admInput('vd', 'email', n.email, 'type="email"')) +
      (vino ? admCampo('Pagó por los vinos ($, sin despacho)', admInput('vd', 'monto', n.monto, 'inputmode="numeric"')) + admCampo('Descuento que le dio (%)', admInput('vd', 'descuento', n.descuento, 'inputmode="numeric" placeholder="0"')) + admCampo('Detalle', admInput('vd', 'detalle', n.detalle, 'placeholder="N° de pedido o vinos"'))
        : admCampo('Plan', admSelect('vd', 'plan', n.plan || '', [['', 'Elige el plan']].concat(Object.keys(d.reglas.planes))))) +
      '</div><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:12px"><span>Comisión: <b>' + plata(com || 0) + '</b></span>' +
      '<button class="btn" id="utwi-vd-anotar" style="margin-left:auto"' + (S.ocupado ? ' disabled' : '') + '>Anotar venta</button></div>' +
      '<p class="ayuda">' + (vino ? 'Anota los vinos cuando el cliente ya pagó. Si es una caja o pack en oferta, cuenta también la rebaja que ya trae. Sobre ' + d.reglas.vino_acuerdo + '% de descuento, tiene que estar conversado antes.' : 'El RUT, el celular o el correo tienen que ser los mismos de la lista del Club: con ellos se siguen sus pagos.') + '</p></div>';
    var pend = referidosPendientes(d.referidos, d.ventas);
    if (pend.length) form = '<div class="card" style="margin-bottom:12px"><h3>Llegaron con código (' + pend.length + ')</h3><p class="ayuda"><b>Vinos:</b> pedidos ya pagados en la tienda. <b>Club:</b> llenaron el formulario de Mercado Pago; todavía no significa que hayan pagado.</p>' + pend.map(function (x) {
      var v = ventaDeReferido(x, d.vendedores, Object.keys(d.reglas.planes));
      return '<div class="grupo"><div><b>' + esc(x.nombre) + '</b><div class="n">' + esc(fechaCorta(v.fecha) + ' · ' + v.vendedor + ' · ' + (x.pedido ? 'Vinos ' + plata(v.monto) + (v.descuento ? ' · ' + v.descuento + '% dcto.' + (v.descuento > d.reglas.vino_acuerdo ? ' (requiere acuerdo previo)' : '') : '') + ' · pedido ' + x.pedido + ' · comisión ' + plata(comisionVino(d.reglas, v.monto, v.descuento)) + ' · ' : '') + (x.detalle || '')) + '</div></div><button class="btn mini" data-vd-usar="' + x.id + '">Pasar al formulario</button><button class="btn sec mini" data-vd-descartar="' + x.id + '">Descartar</button></div>';
    }).join('') + '</div>' + form;
    return form + (cuentas.map(function (c, i) {
      var filas = c.filas.slice().reverse().map(function (x) {
        return '<tr><td style="white-space:nowrap">' + fechaCorta(x.fecha) + '</td><td><b>' + esc(x.cliente) + '</b><div class="mini">' + esc(x.tipo === 'vino' ? 'Vinos ' + plata(x.monto) + (Number(x.descuento) ? ' · ' + Number(x.descuento) + '% dcto.' : '') + (x.detalle ? ' · ' + x.detalle : '') : x.plan + ' ' + x.tipo) + '</div></td>' +
          '<td><span class="pill ' + (x.anulada ? 'gris' : x.falta ? 'warn' : 'ok') + '">' + esc(x.estado) + '</span>' + (x.anulada ? '<div class="mini">' + esc(x.motivo || '') + '</div>' : '') + '</td>' +
          '<td class="num"><b>' + plata(x.ganado) + '</b><div class="mini">de ' + plata(Number(x.comision)) + '</div></td>' +
          '<td style="text-align:right">' + (x.anulada ? '' : '<button class="btn sec mini" data-vd-anular="' + x.id + '">Anular</button>') + '</td></tr>';
      }).join('');
      var meses = Object.keys(c.meses).sort().reverse().map(function (m) {
        return '<details><summary><b>' + mesLargo(m) + '</b>: ' + plata(c.meses[m].total) + '</summary>' + c.meses[m].lineas.map(function (l) { return '<div class="dato"><span>' + esc(l.texto) + '</span><b>' + plata(l.monto) + '</b></div>'; }).join('') + '</details>';
      }).join('');
      return '<div class="card" style="margin-top:12px"><h3>' + esc(c.vendedor) + '</h3><div class="grid g4" style="margin-top:10px">' + kpi(platas(c.saldo), 'saldo por pagar') + kpi(plata(c.ganado), 'ganado en total') + kpi(plata(c.pagado), 'ya pagado') +
        kpi(c.socios, c.meta ? 'socios para la meta · próximo bono a los ' + c.meta[0] : 'socios para la meta') + '</div>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;margin:12px 0"><button class="btn" data-vd-pagar="' + i + '"' + (S.ocupado || c.saldo <= 0 ? ' disabled' : '') + '>Registrar pago del saldo</button><button class="btn sec" data-vd-copiar="' + i + '">Copiar detalle para el vendedor</button></div>' +
        '<div class="scroll" style="max-height:none"><table class="tabla" style="min-width:640px"><thead><tr><th>Venta</th><th>Cliente</th><th>Pagos</th><th class="num">Comisión ganada</th><th></th></tr></thead><tbody>' + filas + '</tbody></table></div>' + (meses ? '<div style="margin-top:12px">' + meses + '</div>' : '') + '</div>';
    }).join('') || '<div class="card" style="margin-top:12px"><p class="dim">Todavía no hay ventas de vendedores.</p></div>') +
      '<p class="ayuda">La comisión se gana cuando el pago del socio está confirmado: lo cobró Reveniu, Mercado Pago o Transdata ese mes, o lo marcaste «Al día» en Club de amigos (transferencias). Plan mensual: mitad con el primer pago y mitad con el tercero. Para la meta de socios, cada uno suma al hacer su tercer pago (los anuales, al pagar el año); la cuenta se acumula y no parte de cero cada mes. Gran Reserva y Premium dan comisión, pero no suman. «Registrar pago» anota el egreso en Comisiones; no transfiere dinero.</p>';
  }
  function conectarVendedores() {
    var a = S.adm, d = a.vend, n = a.vd, hoy = hoyLocal();
    if (a.tab !== 'vendedores' || !d || d.error || !n) return;
    if (!a.refTraidos) {   // al abrir la pestaña: los pedidos de la tienda que llegaron con código
      a.refTraidos = true;
      sb.functions.invoke('referidos', { body: {} }).then(function (r) {
        var x = r.data || {};
        if (r.error || !x.ok) return aviso('No se pudieron traer los pedidos con código: ' + (x.error || (r.error && r.error.message) || 'sin respuesta'), 'err');
        if (x.nuevos) cargarAdmin();
      });
    }
    cada('[data-adm-vd]', function (i) {
      var k = i.getAttribute('data-adm-vd'), rehace = i.tagName === 'SELECT' || k === 'monto' || k === 'descuento';
      i.oninput = function () { n[k] = i.value; };
      i.onchange = function () { n[k] = i.value; if (rehace) pintar(); };
    });
    $('utwi-vd-anotar').onclick = function () {
      var t = function (k) { return String(n[k] || '').trim() || null; }, vino = n.tipo === 'vino', dcto = soloNumero(n.descuento);
      var v = { vendedor: t('vendedor'), tipo: n.tipo, fecha: t('fecha') || hoy, cliente: t('cliente'), rut: t('rut'), celular: t('celular'), email: t('email'),
        plan: vino ? null : t('plan'), monto: vino ? soloNumero(n.monto) : null, descuento: vino ? dcto : 0, detalle: vino ? t('detalle') : null };
      if (!v.vendedor || !v.cliente) return aviso('Falta el vendedor o el cliente.', 'err');
      if (v.fecha > hoy) return aviso('La fecha de la venta no puede ser futura.', 'err');
      if (vino ? !(v.monto > 0) : !v.plan) return aviso(vino ? 'Falta lo que pagó el cliente.' : 'Falta el plan.', 'err');
      if (dcto > 100) return aviso('El descuento va de 0 a 100.', 'err');
      if (vino && !comisionVino(d.reglas, v.monto, dcto)) return aviso('No hay comisión definida para un ' + dcto + '% de descuento.', 'err');
      if (vino && dcto > d.reglas.vino_acuerdo && !window.confirm('Un descuento de ' + dcto + '% pasa de ' + d.reglas.vino_acuerdo + '%. ¿Lo conversaron y aprobaron antes de la venta?')) return;
      if (!vino && !clavesPersona({ email: v.email, celular: v.celular, rut: v.rut }).length) return aviso('Falta el RUT, el celular o el correo del cliente: sin uno de ellos no se pueden seguir sus pagos.', 'err');
      var reparo = reparoVenta(v, d.ventas, a.club);
      if (reparo) return aviso(reparo, 'err');
      v.comision = vino ? comisionVino(d.reglas, v.monto, dcto) : comisionPlan(d.reglas, v.plan, v.tipo);
      S.ocupado = true; pintar();
      sb.from('adm_ventas_vendedor').insert(v).then(function (r) {
        S.ocupado = false;
        if (r.error) return aviso('No se pudo anotar: ' + r.error.message, 'err');
        a.vd = { tipo: v.tipo, vendedor: v.vendedor }; aviso('Venta anotada a nombre de ' + v.vendedor + '.'); cargarAdmin();
      });
    };
    cada('[data-vd-usar]', function (b) {
      b.onclick = function () {
        var x = d.referidos.filter(function (y) { return String(y.id) === b.getAttribute('data-vd-usar'); })[0];
        a.vd = ventaDeReferido(x, d.vendedores, Object.keys(d.reglas.planes)); aviso('Revisa los datos y toca «Anotar venta».');
      };
    });
    cada('[data-vd-descartar]', function (b) {
      b.onclick = function () {
        sb.from('adm_referidos').update({ descartado: true }).eq('id', b.getAttribute('data-vd-descartar')).then(function (r) {
          if (r.error) return aviso('No se pudo descartar: ' + r.error.message, 'err');
          aviso('Descartado.'); cargarAdmin();
        });
      };
    });
    cada('[data-vd-anular]', function (b) {
      b.onclick = function () {
        var motivo = window.prompt('¿Por qué se anula esta venta? Su comisión se descuenta del saldo.');
        if (!motivo || !motivo.trim()) return;
        sb.from('adm_ventas_vendedor').update({ anulada: hoy, motivo: motivo.trim() }).eq('id', b.getAttribute('data-vd-anular')).then(function (r) {
          if (r.error) return aviso('No se pudo anular: ' + r.error.message, 'err');
          aviso('Venta anulada.'); cargarAdmin();
        });
      };
    });
    cada('[data-vd-copiar]', function (b) {
      b.onclick = function () {
        navigator.clipboard.writeText(textoVendedor(admCuentasVend(hoy)[b.getAttribute('data-vd-copiar')], hoy)).then(function () { aviso('Detalle copiado: pégalo en WhatsApp.'); }, function () { aviso('El navegador no dejó copiar.', 'err'); });
      };
    });
    cada('[data-vd-pagar]', function (b) {
      b.onclick = function () {
        var c = admCuentasVend(hoy)[b.getAttribute('data-vd-pagar')];
        if (!(c.saldo > 0) || !window.confirm('¿Ya le pagaste ' + plata(c.saldo) + ' a ' + c.vendedor + '? Queda anotado hoy como egreso en Comisiones.')) return;
        // un pago por vendedor y día: el id_externo es único y frena el doble registro
        admInsertar({ tipo: 'egreso', categoria: 'Comisiones', contraparte: c.vendedor, detalle: 'Comisiones de vendedor al ' + fechaCorta(hoy), monto: c.saldo, fecha: hoy, pagado_en: hoy,
          medio: 'Transferencia', id_externo: 'comision-' + sinTilde(c.vendedor).replace(/[^a-z0-9]+/g, '-') + '-' + hoy }, function () {});
      };
    });
  }

  function admInsertar(fila, despues) {
    if (!(fila.monto > 0)) return aviso('Falta el monto.', 'err');
    S.ocupado = true; pintar();
    sb.from('adm_movimientos').insert(fila).then(function (r) {
      S.ocupado = false;
      if (r.error) return aviso('No se pudo guardar: ' + r.error.message, 'err');
      despues(); aviso('Guardado.'); cargarAdmin();
    });
  }
  function admCambiar(id, cambios, texto) {
    sb.from('adm_movimientos').update(cambios).eq('id', id).then(function (r) {
      if (r.error) return aviso('No se pudo guardar: ' + r.error.message, 'err');
      aviso(texto); cargarAdmin();
    });
  }
  function conectarAdmin() {
    if (S.vista !== 'admin') return;
    conectarClub(); conectarVendedores();
    var a = S.adm, hoy = hoyLocal();
    var mov = function (id) { return a.movs.filter(function (m) { return String(m.id) === String(id); })[0]; };
    cada('[data-adm-tab]', function (b) { b.onclick = function () { a.tab = b.getAttribute('data-adm-tab'); S.msj = ''; pintar(); }; });
    cada('[data-adm-form]', function (d) { d.ontoggle = function () { a.fAbierto = d.open; }; });
    cada('[data-adm-gtab]', function (b) { b.onclick = function () { a.gtab = b.getAttribute('data-adm-gtab'); a.f = { tipo: 'egreso' }; a.gastoMes = b.getAttribute('data-adm-gmes'); pintar(); }; });
    cada('[data-adm-gmes]:not([data-adm-gtab])', function (b) { b.onclick = function () { a.gastoMes = b.getAttribute('data-adm-gmes'); pintar(); }; });
    if ($('utwi-precios-busca')) $('utwi-precios-busca').oninput = function () {
      var q = this.value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
      cada('[data-precio]', function (tr) { tr.style.display = !q || tr.getAttribute('data-precio').normalize('NFD').replace(/[\u0300-\u036f]/g, '').indexOf(q) >= 0 ? '' : 'none'; });
    };
    cada('[data-precio-ver]', function (b) {
      b.onclick = function () {
        var h = document.querySelector('[data-precio-hist="' + b.getAttribute('data-precio-ver') + '"]');
        h.hidden = !h.hidden; b.setAttribute('aria-expanded', String(!h.hidden));
      };
    });
    if ($('utwi-stock-busca')) $('utwi-stock-busca').oninput = function () {
      var q = this.value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
      cada('[data-stock]', function (tr) { tr.style.display = !q || tr.getAttribute('data-stock').normalize('NFD').replace(/[̀-ͯ]/g, '').indexOf(q) >= 0 ? '' : 'none'; });
    };
    if ($('utwi-stock-copiar')) $('utwi-stock-copiar').onclick = function () {
      var hoy = hoyLocal(), todo = a.stock || [], ult = todo.reduce(function (m, f) { return f.fecha > m ? f.fecha : m; }, '');
      var anterior = todo.filter(function (f) { return f.fecha === ult; }), deHoy = todo.filter(function (f) { return f.fecha === hoy; });
      S.ocupado = true; aviso('Leyendo la planilla «Pedidos 2026»…');
      Promise.all([sb.functions.invoke('stock-planilla', { body: {} }),
        fetch('https://raw.githubusercontent.com/drmatper/uptowine-data/main/wines.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })]).then(function (r) {
        var d = r[0].data || {};
        if (r[0].error || !d.ok) throw new Error(d.error || (r[0].error && r[0].error.message) || 'la planilla no respondió');
        var webs = Array.isArray(r[1]) ? r[1].reduce(function (m, w) { m[w.name] = Number(w.price) || 0; return m; }, {}) : null;
        var filas = stockCopia(d.filas, anterior, a.precios || [], webs, hoy);
        if (!filas.length) throw new Error('la planilla no trae productos con existencia');
        return sb.from('adm_stock').delete().eq('fecha', hoy).then(function (x) {
          if (x.error) throw x.error;
          return sb.from('adm_stock').insert(filas);
        }).then(function (x) {
          if (!x.error) return;
          // no entró la copia nueva: se repone la de hoy que se acababa de borrar
          var vuelve = deHoy.map(function (f) { var c = Object.assign({}, f); delete c.id; return c; });
          return (vuelve.length ? sb.from('adm_stock').insert(vuelve) : Promise.resolve()).then(function () { throw x.error; });
        }).then(function () { return cargarAdmin(); }).then(function () {
          S.ocupado = false;
          aviso('Stock copiado de la pestaña «' + d.hoja + '»: ' + filas.length + ' productos con existencia.' + (webs ? '' : ' No se pudo leer la tienda web: quedaron los precios de la copia anterior.'));
        });
      }).catch(function (e) { S.ocupado = false; aviso('No se pudo copiar el stock: ' + (e && e.message || e), 'err'); });
    };
    cada('[data-stock-costo]', function (el) {   // costo anotado a mano: es el costo final de la unidad (no se le suman impuestos)
      el.onchange = function () {
        var f = (a.stock || []).filter(function (x) { return String(x.id) === el.getAttribute('data-stock-costo'); })[0];
        if (!f) return;
        var v = el.value.trim() === '' ? null : soloNumero(el.value), cambio = { costo_bruto: v, costo_neto: null, costo_fuente: v == null ? null : 'Anotado a mano' };
        sb.from('adm_stock').update(cambio).eq('id', f.id).then(function (r) {
          if (r.error) return aviso('No se pudo guardar: ' + r.error.message, 'err');
          Object.assign(f, cambio); S.msj = ''; pintar();
        });
      };
    });
    if ($('utwi-adm-recargar')) $('utwi-adm-recargar').onclick = function () { S.adm.refTraidos = false; cargarAdmin().then(function () { aviso('Datos actualizados.'); }); };
    // los campos escriben directo en el estado; solo repinta lo que cambia el formulario (tipo, casillas)
    ['f', 'v', 'dv'].forEach(function (g) {
      a[g] = a[g] || {};
      cada('[data-adm-' + g + ']', function (i) {
        var k = i.getAttribute('data-adm-' + g), repinta = i.type === 'checkbox' || k === 'tipo';
        i[repinta || i.tagName === 'SELECT' ? 'onchange' : 'oninput'] = function () {
          a[g][k] = i.type === 'checkbox' ? i.checked : i.value;
          if (k === 'tipo') a.f.categoria = '';
          if (repinta) pintar();
        };
      });
    });
    if ($('utwi-adm-devolver')) $('utwi-adm-devolver').onclick = function () {
      var d = a.dv, monto = soloNumero(d.monto);
      if (!monto) return aviso('Falta el monto de la devolución.', 'err');
      admInsertar({ tipo: 'egreso', categoria: CAT_DEVOLUCION, origen: 'manual', contraparte: 'Matías', detalle: (d.detalle || '').trim() || null,
        monto: monto, fecha: d.fecha || hoy, pagado_en: d.fecha || hoy, medio: 'Transferencia' }, function () { a.dv = {}; });
    };
    if ($('utwi-adm-guardar')) $('utwi-adm-guardar').onclick = function () {
      var f = a.f, egreso = f.tipo !== 'ingreso';
      admInsertar({ tipo: egreso ? 'egreso' : 'ingreso', categoria: f.categoria || (egreso ? CAT_EGR.filter(function (c) { return grupoGasto(c) === (a.gtab || 'compras'); })[0] : CAT_ING[0]), origen: 'manual',
        contraparte: (f.contraparte || '').trim() || null, documento: (f.documento || '').trim() || null, detalle: (f.detalle || '').trim() || null,
        monto: soloNumero(f.monto), fecha: f.fecha || hoy, vence: f.vence || null, pagado_en: f.pagada || f.personal ? (f.pagado_en || f.fecha || hoy) : null, medio: egreso && f.personal ? MEDIO_DUENO : null },
        function () { a.f = { tipo: f.tipo }; });
    };
    if ($('utwi-adm-venta')) $('utwi-adm-venta').onclick = function () {
      var v = a.v, fecha = v.fecha || hoy;
      admInsertar({ tipo: 'ingreso', categoria: 'Venta manual', origen: 'manual', contraparte: (v.contraparte || '').trim() || null,
        documento: (v.documento || '').trim() || null, detalle: (v.detalle || '').trim() || null, medio: v.medio || 'Transferencia',
        monto: soloNumero(v.monto), fecha: fecha, pagado_en: v.porcobrar ? null : fecha },
        function () { a.v = {}; });
    };
    cada('[data-adm-pagar]', function (b) {
      b.onclick = function () {
        var m = mov(b.getAttribute('data-adm-pagar')); if (!m) return;
        var dia = window.prompt('¿Qué día se ' + (m.tipo === 'egreso' ? 'pagó' : 'cobró') + '? (AAAA-MM-DD)', hoy);
        if (dia == null) return;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dia.trim()) || isNaN(new Date(dia.trim()).getTime())) return aviso('La fecha va como 2026-12-31.', 'err');
        admCambiar(m.id, { pagado_en: dia.trim() }, m.tipo === 'egreso' ? 'Marcada como pagada.' : 'Marcada como cobrada.');
      };
    });
    cada('[data-adm-deshacer]', function (b) { b.onclick = function () { admCambiar(b.getAttribute('data-adm-deshacer'), { pagado_en: null }, 'Volvió a pendientes.'); }; });
    cada('[data-adm-borrar]', function (b) {
      b.onclick = function () {
        var m = mov(b.getAttribute('data-adm-borrar'));
        if (!m || !window.confirm('¿Borrar "' + (m.contraparte || m.detalle || m.categoria) + '" por ' + plata(m.monto) + '? No se puede deshacer.')) return;
        sb.from('adm_movimientos').delete().eq('id', m.id).then(function (r) {
          if (r.error) return aviso('No se pudo borrar: ' + r.error.message, 'err');
          aviso('Borrado.'); cargarAdmin();
        });
      };
    });
    if ($('utwi-adm-web')) $('utwi-adm-web').onclick = function () {
      S.ocupado = true; aviso('Trayendo los pedidos pagados de la tienda web…');
      sb.functions.invoke('intranet', { body: { accion: 'ventas-web' } }).then(function (r) {
        S.ocupado = false; var d = r.data || {};
        if (r.error || !d.ok) return aviso(d.error || (r.error && r.error.message) || 'No se pudo traer las ventas web.', 'err');
        aviso('Ventas web al día: ' + (d.pedidos || 0) + ' pedidos pagados.'); cargarAdmin();
      });
    };
  }
  // ==/ADM==

  function cargarCotizaciones() {
    return sb.from('cotizaciones').select('*').order('actualizado', { ascending: false }).limit(100).then(function (r) {
      S.cotizaciones = r.error ? [] : (r.data || []);
      pintarCotizaciones();
    });
  }
  function listaCotizacionesHtml() {
    var filas = S.cotizaciones.map(function (c) {
      return '<tr><td class="dim">' + fecha(c.actualizado) + '</td><td><b>' + esc(c.numero || '—') + '</b></td>' +
        '<td>' + esc(c.cliente || '—') + (c.email ? '<div class="mini">' + esc(c.email) + '</div>' : '') + '</td>' +
        '<td>' + plata(c.total) + '<div class="mini">' + c.botellas + (c.botellas === 1 ? ' botella' : ' botellas') + '</div></td>' +
        '<td><span class="pill ' + (c.estado === 'enviada' ? 'ok' : 'gris') + '">' + (c.estado === 'enviada' ? 'enviada' : 'borrador') + '</span></td>' +
        '<td style="text-align:right;white-space:nowrap"><button class="btn sec mini" data-cot-abrir="' + c.id + '">Abrir</button> ' +
        '<button class="btn sec mini" data-cot-dup="' + c.id + '">Duplicar</button> ' +
        '<button class="btn sec mini" data-cot-netos="' + c.id + '" title="Pasar esta cotización al calculador de netos para la factura">Netos</button> ' +
        (c.campana_id ? '<button class="btn sec mini" data-cot-campana="' + c.campana_id + '">Campaña</button> ' : '') +
        '<button class="btn sec mini" data-cot-borrar="' + c.id + '">Borrar</button></td></tr>';
    }).join('') || '<tr><td colspan="6" class="dim" style="padding:14px">Todavía no hay cotizaciones guardadas. Arma una y pulsa <b>Guardar en el historial</b>; las que envías se guardan solas.</td></tr>';
    return '<div class="scroll cotlista"><table class="tabla"><thead><tr><th>Fecha</th><th>N°</th><th>Cliente</th><th>Total</th><th>Estado</th><th></th></tr></thead><tbody>' + filas + '</tbody></table></div>';
  }
  function pintarCotizaciones() {
    var l = $('utwi-cot-lista'); if (!l) return;
    l.innerHTML = S.verCotizaciones ? listaCotizacionesHtml() : '';
    if ($('utwi-cot-hist')) $('utwi-cot-hist').textContent = rotuloHistorialCot();
    conectarCotizaciones();
  }
  function avisoCot(t, err) {
    var m = $('utwi-cot-msg'); if (!m) return aviso(t, err ? 'err' : '');
    m.textContent = t; m.className = err ? 'msj err' : 'msj';
    clearTimeout(avisoCot.t); avisoCot.t = setTimeout(function () { m.textContent = ''; m.className = 'dim'; }, 8000);
  }
  function enviarAlCotizador(msg) {
    var m = $('utwi-cotizador');
    if (m && m.contentWindow) m.contentWindow.postMessage(msg, window.location.origin);
  }
  function cotizacionPorId(id) { return S.cotizaciones.filter(function (c) { return String(c.id) === String(id); })[0]; }
  // Inserta o actualiza. Al guardar a mano una que ya se envio, no se le baja el estado.
  function guardarCotizacion(id, datos, res, estado) {
    var fila = { numero: res.numero || null, cliente: res.cliente || null, email: res.email || null, total: Math.round(res.total || 0), botellas: res.botellas || 0, datos: datos || {}, actualizado: new Date().toISOString() };
    if (!id || estado === 'enviada') fila.estado = estado;
    var p = id ? sb.from('cotizaciones').update(fila).eq('id', id).select().maybeSingle()
               : sb.from('cotizaciones').insert(fila).select().maybeSingle();
    return p.then(function (r) {
      if (r.error) { avisoCot('No se pudo guardar la cotización: ' + r.error.message, true); return null; }
      cargarCotizaciones();
      return r.data ? r.data.id : id;
    });
  }
  function conectarCotizaciones() {
    if ($('utwi-cot-hist')) $('utwi-cot-hist').onclick = function () { S.verCotizaciones = !S.verCotizaciones; pintarCotizaciones(); if (S.verCotizaciones) cargarCotizaciones(); };
    cada('[data-cot-abrir]', function (b) {
      b.onclick = function () {
        var c = cotizacionPorId(b.getAttribute('data-cot-abrir')); if (!c) return;
        enviarAlCotizador({ tipo: 'utw-cargar', id: c.id, estado: c.datos || {} });
        avisoCot('Cotización ' + (c.numero || c.cliente || '') + ' cargada en el cotizador: modifícala y vuelve a guardar o envíala.');
        if ($('utwi-cotizador')) $('utwi-cotizador').scrollIntoView({ behavior: 'smooth' });
      };
    });
    cada('[data-cot-dup]', function (b) {
      b.onclick = function () {
        var c = cotizacionPorId(b.getAttribute('data-cot-dup')); if (!c) return;
        var e = JSON.parse(JSON.stringify(c.datos || {}));
        if (e.campos) e.campos.cNumero = '';   // la copia lleva numero nuevo
        enviarAlCotizador({ tipo: 'utw-cargar', id: null, estado: e });
        avisoCot('Copia de la cotización ' + (c.numero || c.cliente || '') + ' cargada: al guardar queda como una nueva.');
        if ($('utwi-cotizador')) $('utwi-cotizador').scrollIntoView({ behavior: 'smooth' });
      };
    });
    cada('[data-cot-netos]', function (b) {
      b.onclick = function () {
        var c = cotizacionPorId(b.getAttribute('data-cot-netos')); if (!c) return;
        var lineas = lineasDeCotizacion(c.datos, S.catalogo);
        if (!lineas.length) return avisoCot('No pude leer los vinos de esa cotización (o el catálogo de la tienda no cargó).', true);
        if (S.netos.lineas.length && !confirm('El calculador de netos ya tiene líneas. ¿Reemplazarlas por esta cotización?')) return;
        S.netos.lineas = lineas; netosGuardar(); S.vista = 'netos'; pintar();
      };
    });
    cada('[data-cot-campana]', function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-cot-campana');
        var c = S.campanas.filter(function (x) { return String(x.id) === String(id); })[0];
        if (!c) return avisoCot('Esa campaña ya no está en la lista de campañas.', true);
        S.campana = Object.assign({}, c); S.adjuntos = []; S.confirmar = false; S.vista = 'campana'; pintar();
      };
    });
    cada('[data-cot-borrar]', function (b) {
      b.onclick = function () {
        var c = cotizacionPorId(b.getAttribute('data-cot-borrar')); if (!c) return;
        if (!confirm('¿Borrar del historial la cotización ' + (c.numero || c.cliente || '') + '? La campaña, si existe, no se toca.')) return;
        sb.from('cotizaciones').delete().eq('id', c.id).then(function (r) { if (r.error) avisoCot(r.error.message, true); cargarCotizaciones(); });
      };
    });
  }
  // El cotizador se incrusta con srcdoc (la intranet trae el HTML y lo pinta ella misma):
  // asi no hay navegacion a app.uptowine.cl ni service worker de la app en el medio.
  function montarCotizador() {
    var marco = $('utwi-cotizador');
    if (!marco || marco.getAttribute('data-cargado')) return;
    marco.setAttribute('data-cargado', '1');
    fetch(COTIZADOR_URL, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status)); })
      .then(function (html) { marco.srcdoc = html; })
      .catch(function (e) { aviso('No se pudo cargar el cotizador: ' + e.message, 'err'); });
  }
  // Lo que manda el cotizador: PDF en base64 + resumen. Se abre una campana lista para elegir destinatario.
  function recibirCotizacion(ev) {
    // el iframe es srcdoc: hereda el origen de la intranet (uptowine.cl, o localhost en la simulacion)
    if (String(ev.origin || '') !== window.location.origin) return;
    var d = ev.data || {};
    if (d.tipo === 'utw-guardar') {   // boton "Guardar en el historial" del cotizador
      return guardarCotizacion(d.id, d.estado, d.resumen || {}, 'borrador').then(function (id) {
        if (!id) return;
        enviarAlCotizador({ tipo: 'utw-guardada', id: id });
        avisoCot('Cotización guardada en el historial' + (d.resumen && d.resumen.cliente ? ' (' + d.resumen.cliente + ')' : '') + '.');
      });
    }
    if (d.tipo === 'utw-mailing') {   // oferta del cotizador -> campana para muchos, sin PDF
      nuevaCampana({ nombre: 'Oferta \u00b7 ' + (d.titulo || new Date().toLocaleDateString('es-CL')), canal: 'correo', asunto: d.titulo || 'Oferta Up to Wine', cuerpo: ofertaTexto(d) });
      aviso('Mailing de la oferta listo: elige el segmento o los destinatarios, revisa el texto y env\u00edalo por correo o WhatsApp.');
      return;
    }
    if (d.tipo !== 'utw-cotizacion' || !d.pdf) return;
    nuevaCampana({
      nombre: 'Cotización ' + (d.numero || d.cliente || new Date().toLocaleDateString('es-CL')),
      canal: 'correo', asunto: 'Tu cotización Up to Wine' + (d.numero ? ' ' + d.numero : ''),
      cuerpo: cotizacionTexto(d),
    });
    S.adjuntos = [{ nombre: d.nombre || 'cotizacion.pdf', bytes: Math.round(String(d.pdf).length * 0.75), tipo: 'application/pdf', base64: d.pdf }];
    // queda en el historial como enviada; la campana se enlaza cuando se guarde (tiene id recien ahi)
    S.cotizacionDeCampana = null;
    if (d.estado) guardarCotizacion(d.cotizacion_id, d.estado, { cliente: d.cliente, numero: d.numero, email: d.email, total: d.total, botellas: d.botellas }, 'enviada')
      .then(function (id) { S.cotizacionDeCampana = id; });
    aviso('Cotización lista' + (d.cliente ? ' para ' + d.cliente : '') + ': elige el destinatario y el canal (correo o WhatsApp) y envíala. El PDF ya va adjunto.');
  }

  // ---------- Bandeja de WhatsApp ----------
  // Las conversaciones 1 a 1 del número del negocio. Las copia el puente del VPS; aquí se
  // leen, se responden (wa_responder deja el mensaje en la cola del bot) y se marcan atendidas.
  function waPendientes() { return S.wa.chats.filter(function (c) { return c.pendiente_desde; }).length; }
  function waNombre(c) { return (c.contactos && c.contactos.nombre) || c.nombre || fonoBonito(c.numero); }
  function waChat() { return S.wa.chats.filter(function (c) { return c.jid === S.wa.jid; })[0] || null; }
  function waHora(iso) {
    var d = new Date(iso), hoy = new Date();
    var hm = d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });
    return d.toDateString() === hoy.toDateString() ? hm : d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' });
  }
  function waHace(iso) {
    var min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    return min < 60 ? min + ' min' : min < 1440 ? Math.round(min / 60) + ' h' : Math.round(min / 1440) + ' d';
  }
  // silencioso = viene del reloj: solo se repinta si algo cambió y si se está mirando la bandeja
  function cargarBandeja(silencioso) {
    return sb.from('whatsapp_chats').select('*, contactos(nombre)').order('ultimo', { ascending: false }).limit(300).then(function (r) {
      if (r.error) { if (!silencioso) aviso('No se pudo leer la bandeja: ' + r.error.message, 'err'); return; }
      var antes = JSON.stringify(S.wa.chats);
      S.wa.chats = r.data || [];
      if (!silencioso || (S.vista === 'whatsapp' && antes !== JSON.stringify(S.wa.chats))) pintar();
      else {   // en otra vista no se repinta (se perdería lo que se está escribiendo): solo el numerito del menú
        var b = host.querySelector('[data-vista="whatsapp"]');
        if (b) b.innerHTML = 'WhatsApp' + (waPendientes() ? '<span class="n">' + waPendientes() + '</span>' : '');
      }
    });
  }
  function cargarChat(silencioso) {
    var c = waChat();
    if (!c) return Promise.resolve();
    var jid = c.jid;
    return Promise.all([
      sb.from('whatsapp_recibidos').select('id,tipo,texto,propio,fecha').eq('jid', jid).order('fecha', { ascending: false }).limit(200),
      c.numero ? sb.from('whatsapp_outbox').select('id,texto,estado,creado,enviado,por,datos,motivo').eq('numero', c.numero).order('creado', { ascending: false }).limit(100)
               : Promise.resolve({ data: [] }),
    ]).then(function (rs) {
      if (S.wa.jid !== jid) return;   // ya se abrió otra conversación
      var msgs = mezclarChat(rs[0].data, rs[1].data);
      var cambio = JSON.stringify(msgs) !== JSON.stringify(S.wa.msgs);
      if (cambio) { S.wa.abajo = true; S.wa.msgs = msgs; }
      if ((cambio || !silencioso) && S.vista === 'whatsapp') pintar();
    });
  }
  function abrirChat(jid) {
    S.wa.jid = jid; S.wa.msgs = []; S.wa.borrador = ''; S.wa.abajo = true; S.msj = '';
    pintar(); cargarChat();
  }
  function responderChat() {
    var c = waChat(), t = (S.wa.borrador || '').trim();
    if (!c || !t || S.wa.enviando) return;
    S.wa.enviando = true; pintar();
    sb.rpc('wa_responder', { p_jid: c.jid, p_texto: t }).then(function (r) {
      S.wa.enviando = false;
      if (r.error) return aviso('No se pudo enviar: ' + r.error.message, 'err');
      S.wa.borrador = ''; S.msj = '';
      cargarBandeja(true); cargarChat();
    });
  }
  function atenderChat() {
    var c = waChat(); if (!c) return;
    sb.rpc('wa_atender', { p_jid: c.jid }).then(function (r) {
      if (r.error) return aviso(r.error.message, 'err');
      cargarBandeja();
    });
  }
  // cada 30 s: la lista siempre (para el numerito del menú) y la conversación abierta si se está mirando
  var relojBandeja = null;
  function vigilarBandeja() {
    if (relojBandeja) return;
    relojBandeja = setInterval(function () {
      if (!S.sesion || !S.admin || document.hidden) return;
      cargarBandeja(true);
      if (S.vista === 'whatsapp' && S.wa.jid) cargarChat(true);
    }, 30000);
  }

  function vistaWhatsApp() {
    var pend = waPendientes(), c = waChat();
    var chats = S.wa.chats.filter(function (x) { return !S.wa.soloPend || x.pendiente_desde; });
    var lista = chats.map(function (x) {
      return '<button class="wa-chat' + (x.jid === S.wa.jid ? ' on' : '') + '" data-wa-chat="' + esc(x.jid) + '">' +
        '<b>' + esc(waNombre(x)) + '<span>' + (x.ultimo ? waHora(x.ultimo) : '') + '</span></b>' +
        '<p>' + (x.pendiente_desde ? '<span class="pill crim">sin responder · ' + waHace(x.pendiente_desde) + '</span> ' : (x.ultimo_propio ? '✓ ' : '')) +
        esc(x.ultimo_texto || '') + '</p></button>';
    }).join('') || '<p class="dim" style="padding:16px">' + (S.wa.soloPend ? 'Nada pendiente: todo respondido. 🎉' : 'Todavía no hay conversaciones.') + '</p>';

    var conv;
    if (!c) {
      conv = '<div class="card dim" style="padding:28px;text-align:center">Elige una conversación de la lista para leerla y responder.</div>';
    } else {
      var puede = /^569\d{8}$/.test(c.numero || ''), dia = '';
      var burbujas = S.wa.msgs.map(function (m) {
        var d = new Date(m.cuando), esteDia = d.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
        var sep = esteDia !== dia ? '<div class="wa-dia">' + esc(esteDia) + '</div>' : '';
        dia = esteDia;
        return sep + '<div class="wa-m ' + m.lado + (m.mal ? ' mal' : '') + '">' + esc(m.texto) +
          '<small>' + esc(d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }) + (m.nota ? ' · ' + m.nota : '')) + '</small></div>';
      }).join('') || '<p class="dim" style="text-align:center">Cargando…</p>';
      conv = '<div class="card">' +
        '<div class="cab" style="margin-bottom:10px"><button class="btn sec mini wa-volver" id="utwi-wa-volver">← Chats</button>' +
        '<div><h3>' + esc(waNombre(c)) + '</h3><span class="dim">' + esc(fonoBonito(c.numero)) + '</span></div>' +
        '<div class="sp">' +
        (c.pendiente_desde ? '<span class="pill crim" style="align-self:center">sin responder · ' + waHace(c.pendiente_desde) + '</span>' +
            '<button class="btn sec mini" id="utwi-wa-atender" title="Ya se resolvió o no necesita respuesta">Marcar atendido</button>'
          : (c.atendido_por ? '<span class="dim" style="align-self:center">Atendió ' + esc(String(c.atendido_por).split('@')[0]) + ' · ' + waHora(c.atendido_en) + '</span>' : '')) +
        (c.contacto_id ? '<button class="btn sec mini" data-ficha="' + c.contacto_id + '">Ficha</button>' : '') +
        '</div></div>' +
        '<div class="scroll wa-msgs" id="utwi-wa-msgs">' + burbujas + '</div>' +
        (puede
          ? '<div class="wa-caja"><textarea id="utwi-wa-texto" placeholder="Escribe la respuesta… (Ctrl + Enter para enviar)"' + (S.wa.enviando ? ' disabled' : '') + '>' + esc(S.wa.borrador) + '</textarea>' +
            '<button class="btn" id="utwi-wa-enviar"' + (S.wa.enviando ? ' disabled' : '') + '>' + (S.wa.enviando ? 'Enviando…' : 'Enviar') + '</button></div>' +
            '<p class="mini" style="margin:6px 0 0">Sale por el WhatsApp del negocio en unos segundos. Las fotos y audios se ven en el teléfono.</p>'
          : '<p class="msj err" style="margin:10px 0 0">Este chat no tiene un celular chileno reconocido: respóndelo desde el teléfono.</p>') +
        '</div>';
    }

    return '<div class="cab"><h1>WhatsApp</h1><div class="sp">' +
      '<button class="chip' + (!S.wa.soloPend ? ' on' : '') + '" data-wa-filtro="todos">Todos</button>' +
      '<button class="chip' + (S.wa.soloPend ? ' on' : '') + '" data-wa-filtro="pend">Sin responder' + (pend ? ' · ' + pend : '') + '</button>' +
      '<button class="btn sec mini" id="utwi-wa-recargar">Actualizar</button></div></div>' +
      '<div class="wa' + (c ? ' abierto' : '') + '"><div class="wa-col1"><div class="scroll wa-lista">' + lista + '</div></div>' +
      '<div class="wa-col2">' + conv + '</div></div>';
  }
  function conectarBandeja() {
    cada('[data-wa-chat]', function (b) { b.onclick = function () { abrirChat(b.getAttribute('data-wa-chat')); }; });
    cada('[data-wa-filtro]', function (b) { b.onclick = function () { S.wa.soloPend = b.getAttribute('data-wa-filtro') === 'pend'; pintar(); }; });
    if ($('utwi-wa-recargar')) $('utwi-wa-recargar').onclick = function () { cargarBandeja(); cargarChat(true); };
    if ($('utwi-wa-volver')) $('utwi-wa-volver').onclick = function () { S.wa.jid = null; S.wa.msgs = []; pintar(); };
    if ($('utwi-wa-atender')) $('utwi-wa-atender').onclick = atenderChat;
    if ($('utwi-wa-enviar')) $('utwi-wa-enviar').onclick = responderChat;
    var t = $('utwi-wa-texto');
    if (t) {
      t.oninput = function () { S.wa.borrador = t.value; };
      t.onkeydown = function (ev) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); S.wa.borrador = t.value; responderChat(); } };
    }
    var caja = $('utwi-wa-msgs');
    if (caja && S.wa.abajo) { caja.scrollTop = caja.scrollHeight; S.wa.abajo = false; }
  }

  function vistaPlantillas() {
    var filas = S.plantillas.map(function (p) {
      return '<tr><td><b>' + esc(p.nombre) + '</b><div class="mini">' + (p.html ? '🎨 Diseño HTML' : esc((p.cuerpo || '').slice(0, 70).replace(/\n/g, ' ')) + '…') + '</div></td>' +
        '<td>' + (p.canal === 'correo' ? '✉️ Correo' : '💬 WhatsApp') + '</td>' +
        '<td class="dim">' + esc(p.asunto || '—') + '</td><td class="dim">' + fecha(p.actualizado) + '</td>' +
        '<td style="text-align:right"><button class="btn sec mini" data-plantilla-editar="' + p.id + '">Editar</button> ' +
        '<button class="btn sec mini" data-plantilla-usar="' + p.id + '">Usar</button> ' +
        '<button class="btn sec mini" data-plantilla-borrar="' + p.id + '">Archivar</button></td></tr>';
    }).join('') || '<tr><td colspan="5" class="dim" style="padding:18px">Sin plantillas guardadas.</td></tr>';

    var e = S.plantillaEdit;
    var editor = !e ? '' :
      '<div class="card" style="margin-bottom:16px"><h3 style="margin:0 0 10px">Editar plantilla</h3>' +
      '<div class="grid g2"><div><label class="lbl" for="utwi-pl-nombre">Nombre</label><input id="utwi-pl-nombre" value="' + esc(e.nombre) + '"></div>' +
      (e.canal === 'correo' ? '<div><label class="lbl" for="utwi-pl-asunto">Asunto</label><input id="utwi-pl-asunto" value="' + esc(e.asunto || '') + '"></div>' : '<div><label class="lbl">Canal</label><div class="dim" style="padding:9px 0">💬 WhatsApp</div></div>') + '</div>' +
      (e.html ? editorHtmlMarkup('utwi-pl-editor')
        : '<label class="lbl" for="utwi-pl-cuerpo">Mensaje</label>' + barraEmojis() + '<textarea id="utwi-pl-cuerpo">' + esc(e.cuerpo || '') + '</textarea>' +
          '<p class="ayuda">Variables: <code>{nombre}</code> <code>{plan}</code> <code>{mes}</code> · lo que va entre <code>[corchetes]</code> se completa en cada envío.</p>') +
      '<div style="display:flex;gap:8px;margin-top:10px"><button class="btn" id="utwi-pl-guardar"' + (S.ocupado ? ' disabled' : '') + '>Guardar</button>' +
      '<button class="btn sec" id="utwi-pl-cancelar">Cancelar</button></div></div>';

    return '<div class="cab"><h1>Plantillas</h1><div class="sp"><button class="btn" data-nueva="1">Nueva campaña</button></div></div>' + editor +
      '<div class="scroll"><table class="tabla"><thead><tr><th>Plantilla</th><th>Canal</th><th>Asunto</th><th>Modificada</th><th></th></tr></thead>' +
      '<tbody>' + filas + '</tbody></table></div>' +
      '<h3 style="margin:18px 0 10px">Diseños listos para usar</h3>' +
      '<div class="grid g4">' + GALERIA.map(function (g, i) {
        return '<div class="card"><h3>' + esc(g.nombre) + '</h3><p class="mini" style="margin:6px 0 12px">' + esc(g.asunto) + '</p>' +
          '<button class="btn sec mini" data-galeria="' + i + '">Usar este</button></div>';
      }).join('') + '</div>';
  }

  // ---------- Historial ----------
  function vistaHistorial() {
    var filas = S.historial.map(function (m) {
      var clase = m.estado === 'enviado' ? 'ok' : (m.estado === 'fallido' || m.estado === 'rechazado') ? 'warn' : 'gris';
      return '<tr><td>' + (m.canal === 'correo' ? '✉️' : '💬') + '</td>' +
        '<td><b>' + esc(m.titulo || '(sin asunto)') + '</b><div class="mini">' + esc((m.cuerpo || '').replace(/<[^>]*>/g, ' ').slice(0, 80)) + '</div></td>' +
        '<td><span class="pill ' + clase + '">' + esc(m.estado) + '</span>' + pillsCorreo(m) + '</td>' +
        '<td class="dim">' + fecha(m.creado) + '</td>' +
        '<td style="text-align:right">' + (m.contacto_id ? '<button class="btn sec mini" data-ficha="' + m.contacto_id + '">Contacto</button>' : '') + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="dim" style="padding:18px">Todavía no se ha enviado nada.</td></tr>';

    return '<div class="cab"><h1>Historial</h1><div class="sp"><button class="btn sec" id="utwi-recargar">Actualizar</button></div></div>' +
      '<div class="scroll"><table class="tabla"><thead><tr><th></th><th>Mensaje</th><th>Estado</th><th>Fecha</th><th></th></tr></thead>' +
      '<tbody>' + filas + '</tbody></table></div>';
  }

  // ==========================================================================
  // 7) Eventos
  // ==========================================================================

  var $ = function (id) { return document.getElementById(id); };
  var cada = function (sel, fn) { Array.prototype.forEach.call(host.querySelectorAll(sel), fn); };
  var reloj = null;

  var MARCAS = {
    titulo: ['## ', ''], negrita: ['**', '**'], lista: ['- ', ''],
    enlace: ['[texto](', 'https://uptowine.cl)'], boton: ['[[Ver el catálogo|', 'https://uptowine.cl]]'],
    imagen: ['![foto](', 'https://…jpg)'], separador: ['\n---\n', ''], nombre: ['{nombre}', ''],
  };

  var BLOQUES = { titulo: 1, lista: 1, boton: 1, imagen: 1, separador: 1 };

  var EMOJIS = ['🍷', '🍾', '🥂', '🍇', '🎉', '✨', '🔥', '❤️', '😊', '🙂', '😉', '👌', '👉', '🙌', '👏', '🎁', '🎄', '📦', '🚚', '📍', '⏰', '✅', '🥩', '🧀', '🍝', '🌊'];
  function barraEmojis() {
    return '<div class="barra emojis">' + EMOJIS.map(function (e) { return '<button type="button" data-emoji="' + e + '" title="Insertar ' + e + '">' + e + '</button>'; }).join('') + '</div>';
  }
  function insertarEmoji(e) {
    var t = $('utwi-cuerpo') || $('utwi-pl-cuerpo');
    if (t) {   // texto simple (correo o WhatsApp): en el cursor
      var ini = t.selectionStart, fin = t.selectionEnd;
      t.value = t.value.slice(0, ini) + e + t.value.slice(fin);
      if (t.id === 'utwi-cuerpo') S.campana.cuerpo = t.value; else S.plantillaEdit.cuerpo = t.value;
      t.focus(); t.selectionStart = t.selectionEnd = ini + e.length;
      if (t.id === 'utwi-cuerpo') refrescarPrevia();
      return;
    }
    var marco = $('utwi-editor-html') || $('utwi-pl-editor');   // diseno HTML: donde este el cursor dentro del iframe
    if (marco && marco.contentDocument) {
      marco.contentWindow.focus();
      marco.contentDocument.execCommand('insertText', false, e);
      marco.contentDocument.dispatchEvent(new Event('input'));
    }
  }

  function insertarMarca(clave) {
    var t = $('utwi-cuerpo'); if (!t) return;
    var m = MARCAS[clave], ini = t.selectionStart, fin = t.selectionEnd;
    var medio = t.value.slice(ini, fin);
    // un título o un botón empiezan en su propia línea: pegados al párrafo anterior
    // no se ven como bloque
    var antes = '';
    if (BLOQUES[clave] && ini > 0) {
      var cola = t.value.slice(0, ini);
      antes = /\n\n$/.test(cola) ? '' : /\n$/.test(cola) ? '\n' : '\n\n';
    }
    t.value = t.value.slice(0, ini) + antes + m[0] + medio + m[1] + t.value.slice(fin);
    S.campana.cuerpo = t.value;
    t.focus();
    t.selectionStart = t.selectionEnd = ini + antes.length + m[0].length + medio.length + m[1].length;
    refrescarPrevia();
  }

  function conectar() {
    montarCotizador();
    conectarCotizaciones();
    conectarNetos();
    if (SOLO_ADM) conectarAdmin();
    conectarBandeja();
    if ($('utwi-salir')) $('utwi-salir').onclick = function () { S.sel = {}; S.msj = ''; sb.auth.signOut(); };

    cada('[data-vista]', function (b) {
      b.onclick = function () {
        S.vista = b.getAttribute('data-vista'); S.confirmar = false;
        if (S.vista === 'historial') cargarHistorial(); else if (S.vista === 'whatsapp') { pintar(); cargarBandeja(true); cargarChat(true); } else pintar();
      };
    });
    cada('[data-nueva]', function (b) { b.onclick = function () { nuevaCampana(); }; });
    cada('[data-galeria]', function (b) {
      b.onclick = function () {
        var g = GALERIA[Number(b.getAttribute('data-galeria'))];
        nuevaCampana({ nombre: g.nombre, asunto: g.asunto, cuerpo: g.cuerpo, canal: 'correo',
          destinatarios: Object.keys(S.sel).filter(function (k) { return S.sel[k]; }).map(Number) });
      };
    });
    if ($('utwi-sync')) $('utwi-sync').onclick = sincronizar;
    if ($('utwi-limpiar')) $('utwi-limpiar').onclick = limpiarImportados;
    if ($('utwi-recargar')) $('utwi-recargar').onclick = cargarHistorial;

    // ---- contactos ----
    var buscar = $('utwi-buscar');
    if (buscar) {
      buscar.oninput = function () { clearTimeout(reloj); reloj = setTimeout(function () { S.q = buscar.value; cargarContactos(); }, 350); };
      buscar.onkeydown = function (ev) { if (ev.key === 'Enter') { clearTimeout(reloj); S.q = buscar.value; cargarContactos(); } };
    }
    cada('[data-filtro]', function (b) {
      b.onclick = function () { S[b.getAttribute('data-filtro')] = b.getAttribute('data-valor'); cargarContactos(); };
    });
    cada('[data-emoji]', function (b) { b.onmousedown = function (ev) { ev.preventDefault(); }; b.onclick = function () { insertarEmoji(b.getAttribute('data-emoji')); }; });
    cada('[data-marca]', function (b) {
      if (b.tagName === 'INPUT') {
        b.onclick = function (ev) { ev.stopPropagation(); S.sel[b.getAttribute('data-marca')] = b.checked; pintar(); };
      } else {
        b.onclick = function () { insertarMarca(b.getAttribute('data-marca')); };
      }
    });
    if ($('utwi-todos')) $('utwi-todos').onclick = function () {
      var marcar = $('utwi-todos').checked;
      S.contactos.forEach(function (c) { S.sel[c.id] = marcar && !c.baja; });
      pintar();
    };
    cada('[data-ficha]', function (b) { b.onclick = function (ev) { ev.stopPropagation(); abrirFicha(b.getAttribute('data-ficha')); }; });
    if ($('utwi-campana-sel')) $('utwi-campana-sel').onclick = function () {
      nuevaCampana({ destinatarios: Object.keys(S.sel).filter(function (k) { return S.sel[k]; }).map(Number) });
    };
    if ($('utwi-exportar')) $('utwi-exportar').onclick = exportarCSV;
    if ($('utwi-importar')) $('utwi-importar').onclick = function () {
      var entrada = document.createElement('input');
      entrada.type = 'file'; entrada.accept = '.csv,text/csv';
      entrada.onchange = function () {
        var f = entrada.files[0]; if (!f) return;
        var lector = new FileReader();
        lector.onload = function () {
          var datos = csvLeer(String(lector.result));
          if (!datos.filas.length) return aviso('Ese CSV no trae filas.', 'err');
          var mapa = csvMapear(datos.cabeceras);
          if (mapa.tipo === 'contactos' && mapa.email < 0 && mapa.celular < 0 && mapa.rut < 0) return aviso('El CSV necesita una columna de correo, celular o RUT.', 'err');
          S.importar = { cabeceras: datos.cabeceras, filas: datos.filas, mapa: mapa };
          pintar();
        };
        lector.readAsText(f);
      };
      entrada.click();
    };
    if ($('utwi-cancelar-import')) $('utwi-cancelar-import').onclick = function () { S.importar = null; pintar(); };
    if ($('utwi-confirmar-import')) $('utwi-confirmar-import').onclick = function () { importarCSV(S.importar.filas, S.importar.mapa); };
    if ($('utwi-guardar-segmento')) $('utwi-guardar-segmento').onclick = function () {
      var nombre = window.prompt('Nombre del segmento (queda guardado con los filtros actuales)');
      if (nombre && nombre.trim()) guardarSegmento(nombre.trim());
    };
    if ($('utwi-segmento')) $('utwi-segmento').onchange = function () { if (this.value) aplicarSegmento(this.value); };

    // ---- ficha ----
    if ($('utwi-velo')) $('utwi-velo').onclick = function () { S.ficha = null; pintar(); };
    if ($('utwi-cerrar-ficha')) $('utwi-cerrar-ficha').onclick = function () { S.ficha = null; pintar(); };
    cada('[data-resultados]', function (b) {
      b.onclick = function () {
        S.resultados = S.campanas.filter(function (x) { return String(x.id) === String(b.getAttribute('data-resultados')); })[0] || null;
        cargarCampanas();   // refresca las metricas al abrir
      };
    });
    ['utwi-velo-res', 'utwi-cerrar-res'].forEach(function (id) { if ($(id)) $(id).onclick = function () { S.resultados = null; pintar(); }; });
    if ($('utwi-f-guardar')) $('utwi-f-guardar').onclick = function () {
      guardarContacto({ nombre: $('utwi-f-nombre').value, email: $('utwi-f-email').value || null,
        celular: $('utwi-f-celular').value || null, rut: rutNormalizar($('utwi-f-rut').value) || null,
        comuna: $('utwi-f-comuna').value || null, notas: $('utwi-f-notas').value }, S.ficha.id);
    };
    if ($('utwi-f-baja')) $('utwi-f-baja').onclick = function () {
      guardarContacto({ baja: !S.ficha.baja }, S.ficha.id);
    };
    if ($('utwi-f-escribir')) $('utwi-f-escribir').onclick = function () {
      var id = S.ficha.id; S.ficha = null;
      nuevaCampana({ destinatarios: [Number(id)], nombre: 'Mensaje directo' });
    };
    if ($('utwi-add-etiqueta')) $('utwi-add-etiqueta').onclick = function () {
      var e = ($('utwi-f-etiqueta').value || '').trim(); if (!e) return;
      var ya = S.ficha.etiquetas || [];
      if (ya.indexOf(e) === -1) guardarContacto({ etiquetas: ya.concat([e]) }, S.ficha.id);
    };
    cada('[data-quita-etiqueta]', function (b) {
      b.onclick = function () {
        var e = b.getAttribute('data-quita-etiqueta');
        guardarContacto({ etiquetas: (S.ficha.etiquetas || []).filter(function (x) { return x !== e; }) }, S.ficha.id);
      };
    });

    // ---- etiquetas ----
    if ($('utwi-filtro-etiqueta')) $('utwi-filtro-etiqueta').onchange = function () {
      S.etiqueta = this.value; cargarContactos();
    };
    if ($('utwi-filtro-excluir')) $('utwi-filtro-excluir').onchange = function () {
      S.excluir = this.value; cargarContactos();
    };
    if ($('utwi-poner-etiqueta')) $('utwi-poner-etiqueta').onchange = function () {
      var v = this.value; this.value = '';
      if (v === '__nueva__') {
        var nueva = window.prompt('Nombre de la etiqueta nueva');
        if (nueva && nueva.trim()) etiquetarSeleccion(nueva.trim(), false);
        return;
      }
      if (v) etiquetarSeleccion(v, false);
    };
    if ($('utwi-quitar-etiqueta')) $('utwi-quitar-etiqueta').onchange = function () {
      var v = this.value; this.value = '';
      if (v) etiquetarSeleccion(v, true);
    };
    if ($('utwi-limpiar-sel')) $('utwi-limpiar-sel').onclick = function () { S.sel = {}; pintar(); };
    if ($('utwi-crear-etiqueta')) $('utwi-crear-etiqueta').onclick = function () {
      var n = ($('utwi-nueva-etiqueta').value || '').trim();
      if (!n) return aviso('Escribe el nombre de la etiqueta.', 'err');
      crearEtiqueta(n, $('utwi-nuevo-color').value);
    };
    cada('[data-color]', function (sel) {
      sel.onchange = function () { colorEtiqueta(sel.getAttribute('data-color'), sel.value); };
    });
    cada('[data-ver-etiqueta]', function (b) {
      b.onclick = function () {
        S.etiqueta = b.getAttribute('data-ver-etiqueta'); S.vista = 'contactos';
        cargarContactos();
      };
    });
    cada('[data-escribir-etiqueta]', function (b) {
      b.onclick = function () {
        var e = b.getAttribute('data-escribir-etiqueta');
        consultaCompleta({ etiqueta: e }).then(function (todos) {
          nuevaCampana({ nombre: 'A los de ' + e, destinatarios: todos.map(function (c) { return c.id; }) });
        }).catch(function (err) { aviso(String(err.message || err), 'err'); });
      };
    });
    cada('[data-renombrar]', function (b) {
      b.onclick = function () { renombrarEtiqueta(b.getAttribute('data-renombrar')); };
    });
    cada('[data-borrar-etiqueta]', function (b) {
      b.onclick = function () { borrarEtiqueta(b.getAttribute('data-borrar-etiqueta'), b.getAttribute('data-n')); };
    });

    // ---- campañas ----
    cada('[data-campana]', function (b) {
      b.onclick = function () {
        var c = S.campanas.filter(function (x) { return String(x.id) === String(b.getAttribute('data-campana')); })[0];
        if (c) { S.campana = Object.assign({}, c); S.adjuntos = []; S.confirmar = false; S.vista = 'campana'; pintar(); }
      };
    });
    cada('[data-duplicar]', function (b) {
      b.onclick = function () {
        var c = S.campanas.filter(function (x) { return String(x.id) === String(b.getAttribute('data-duplicar')); })[0];
        if (c) nuevaCampana({ nombre: c.nombre + ' (copia)', canal: c.canal, asunto: c.asunto, cuerpo: c.cuerpo, segmento_id: c.segmento_id, destinatarios: c.destinatarios });
      };
    });
    cada('[data-canal]', function (b) {
      b.onclick = function () { S.campana.canal = b.getAttribute('data-canal'); S.confirmar = false; pintar(); };
    });
    cada('[data-previa]', function (b) {
      b.onclick = function () { S.previa = b.getAttribute('data-previa'); pintar(); };
    });
    if ($('utwi-nombre')) $('utwi-nombre').oninput = function () { S.campana.nombre = this.value; };
    montarEditorHtml('utwi-editor-html', S.campana);
    if ($('utwi-quitar-html')) $('utwi-quitar-html').onclick = function () {
      if (window.confirm('¿Dejar el diseño HTML y volver al texto simple? Se pierde el diseño en esta campaña.')) { S.campana.html = null; pintar(); }
    };
    if ($('utwi-asunto')) $('utwi-asunto').oninput = function () { S.campana.asunto = this.value; };
    var cuerpo = $('utwi-cuerpo');
    if (cuerpo) cuerpo.oninput = function () {
      S.campana.cuerpo = cuerpo.value;          // sin repintar: se perdería el cursor
      clearTimeout(reloj); reloj = setTimeout(refrescarPrevia, 450);
    };
    if ($('utwi-destinatarios')) $('utwi-destinatarios').onchange = function () {
      S.campana.segmento_id = this.value ? Number(this.value) : null;
      if (this.value) S.campana.destinatarios = [];
      S.confirmar = false; pintar();
    };
    if ($('utwi-elegir')) $('utwi-elegir').onclick = abrirPicker;
    if (S.picker) {
      var cerrarPk = function () { S.picker = null; pintar(); refrescarPrevia(); };
      ['utwi-velo-pk', 'utwi-pk-listo', 'utwi-pk-listo2'].forEach(function (id) { if ($(id)) $(id).onclick = cerrarPk; });
      var pkBuscar = $('utwi-pk-buscar');
      if (pkBuscar) pkBuscar.oninput = function () { clearTimeout(reloj); reloj = setTimeout(function () { S.picker.q = pkBuscar.value; pintar(); }, 250); };
      cada('[data-grupo]', function (cb) {
        cb.onchange = function () {
          var partes = cb.getAttribute('data-grupo').split(':'), tipo = partes[0], valor = partes.slice(1).join(':');
          var ids = S.picker.todos.filter(function (c) {
            return tipo === 'etiqueta' ? (c.etiquetas || []).indexOf(valor) !== -1 : c.club_estado === valor;
          }).map(function (c) { return c.id; });
          var set = elegidosSet();
          ids.forEach(function (id) { set[id] = cb.checked; });
          fijarDestinatarios(set); pintar();
        };
      });
      cada('[data-pk-id]', function (cb) {
        cb.onchange = function () { var set = elegidosSet(); set[cb.getAttribute('data-pk-id')] = cb.checked; fijarDestinatarios(set); pintar(); };
      });
      if ($('utwi-pk-visibles')) $('utwi-pk-visibles').onclick = function () {
        var q = (S.picker.q || '').toLowerCase().trim();
        var ids = S.picker.todos.filter(function (c) {
          return !q || (c.nombre || '').toLowerCase().indexOf(q) !== -1 || (c.email || '').toLowerCase().indexOf(q) !== -1 || (c.celular || '').indexOf(q) !== -1;
        }).slice(0, 200).map(function (c) { return c.id; });
        var set = elegidosSet(); ids.forEach(function (id) { set[id] = true; }); fijarDestinatarios(set); pintar();
      };
      if ($('utwi-pk-limpiar')) $('utwi-pk-limpiar').onclick = function () { fijarDestinatarios({}); pintar(); };
    }
    if ($('utwi-guardar-campana')) $('utwi-guardar-campana').onclick = function () { guardarCampana(); };
    if ($('utwi-prueba')) $('utwi-prueba').onclick = enviarPrueba;
    if ($('utwi-prueba-wa')) $('utwi-prueba-wa').onclick = enviarPruebaWhatsApp;
    if ($('utwi-enviar')) $('utwi-enviar').onclick = function () {
      if (S.confirmar) enviarCampana(); else { S.confirmar = true; pintar(); }
    };
    if ($('utwi-programar')) $('utwi-programar').onclick = function () {
      var d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0);   // manana a las 10
      S.programar = fechaLocal(d); S.confirmar = false; pintar();
    };
    if ($('utwi-programar-no')) $('utwi-programar-no').onclick = function () { S.programar = null; pintar(); };
    if ($('utwi-fecha')) $('utwi-fecha').onchange = function () { S.programar = this.value; };
    if ($('utwi-programar-ok')) $('utwi-programar-ok').onclick = function () { programarCampana($('utwi-fecha').value); };
    if ($('utwi-desprogramar')) $('utwi-desprogramar').onclick = desprogramarCampana;
    if ($('utwi-archivo')) $('utwi-archivo').onchange = function () { sumarAdjuntos(this.files); this.value = ''; };
    cada('[data-quita-dest]', function (b) {
      b.onclick = function () {
        var set = elegidosSet(); delete set[b.getAttribute('data-quita-dest')]; fijarDestinatarios(set); pintar();
      };
    });
    cada('[data-quita]', function (b) {
      b.onclick = function () { S.adjuntos.splice(Number(b.getAttribute('data-quita')), 1); pintar(); };
    });
    if ($('utwi-guardar-plantilla')) $('utwi-guardar-plantilla').onclick = function () {
      if (!(S.campana.html || S.campana.cuerpo.trim())) return aviso('Escribe el mensaje antes de guardarlo como plantilla.', 'err');
      if (S.campana.plantilla_id) {   // vino de una plantilla: se actualiza esa, no se crea otra
        return sb.from('plantillas').update({ asunto: S.campana.canal === 'correo' ? S.campana.asunto : null, cuerpo: S.campana.cuerpo, html: S.campana.html || null, actualizado: new Date().toISOString() })
          .eq('id', S.campana.plantilla_id).then(function (r) {
            if (r.error) return aviso(r.error.message, 'err');
            aviso('Plantilla actualizada.'); cargarPlantillas();
          });
      }
      var nombre = window.prompt('Nombre de la nueva plantilla', S.campana.nombre || '');
      if (nombre && nombre.trim()) guardarPlantillaDesdeCampana(nombre.trim());
    };
    if ($('utwi-usar-plantilla')) $('utwi-usar-plantilla').onchange = function () {
      var p = S.plantillas.filter(function (x) { return String(x.id) === String(this.value); }.bind(this))[0];
      if (!p) return;
      S.campana.asunto = p.asunto || ''; S.campana.cuerpo = p.cuerpo || ''; S.campana.html = p.html || null; S.campana.plantilla_id = p.id;
      if (!S.campana.nombre) S.campana.nombre = p.nombre;
      pintar();
    };

    // ---- plantillas ----
    cada('[data-plantilla-editar]', function (b) {
      b.onclick = function () {
        var p = S.plantillas.filter(function (x) { return String(x.id) === String(b.getAttribute('data-plantilla-editar')); })[0];
        if (p) { S.plantillaEdit = Object.assign({}, p); pintar(); window.scrollTo(0, 0); }
      };
    });
    // los campos escriben directo en la copia; asi pintar() no pisa lo que se esta tipeando
    if ($('utwi-pl-nombre')) $('utwi-pl-nombre').oninput = function () { S.plantillaEdit.nombre = this.value; };
    if ($('utwi-pl-asunto')) $('utwi-pl-asunto').oninput = function () { S.plantillaEdit.asunto = this.value; };
    if ($('utwi-pl-cuerpo')) $('utwi-pl-cuerpo').oninput = function () { S.plantillaEdit.cuerpo = this.value; };
    montarEditorHtml('utwi-pl-editor', S.plantillaEdit);
    if ($('utwi-pl-cancelar')) $('utwi-pl-cancelar').onclick = function () { S.plantillaEdit = null; pintar(); };
    if ($('utwi-pl-guardar')) $('utwi-pl-guardar').onclick = function () {
      var e = S.plantillaEdit;
      if (!e.nombre.trim()) return aviso('La plantilla necesita un nombre.', 'err');
      if (!(e.html || (e.cuerpo || '').trim())) return aviso('El mensaje no puede quedar vacío.', 'err');
      S.ocupado = true; pintar();
      sb.from('plantillas').update({ nombre: e.nombre.trim(), asunto: e.canal === 'correo' ? (e.asunto || '') : null, cuerpo: e.cuerpo || '', html: e.html || null, actualizado: new Date().toISOString() })
        .eq('id', e.id).then(function (r) {
          S.ocupado = false;
          if (r.error) { pintar(); return aviso(/duplicate|unique/i.test(r.error.message) ? 'Ya existe otra plantilla con ese nombre.' : r.error.message, 'err'); }
          S.plantillaEdit = null; aviso('Plantilla guardada.'); cargarPlantillas();
        });
    };
    cada('[data-plantilla-usar]', function (b) {
      b.onclick = function () {
        var p = S.plantillas.filter(function (x) { return String(x.id) === String(b.getAttribute('data-plantilla-usar')); })[0];
        if (p) nuevaCampana({ nombre: p.nombre, canal: p.canal, asunto: p.asunto || '', cuerpo: p.cuerpo, html: p.html || null, plantilla_id: p.id });
      };
    });
    cada('[data-plantilla-borrar]', function (b) {
      b.onclick = function () {
        var p = S.plantillas.filter(function (x) { return String(x.id) === String(b.getAttribute('data-plantilla-borrar')); })[0];
        if (p && window.confirm('¿Archivar la plantilla "' + p.nombre + '"?')) {
          sb.from('plantillas').update({ archivada: true }).eq('id', p.id).then(function () {
            aviso('Plantilla archivada.'); cargarPlantillas();
          });
        }
      };
    });
  }
})();
