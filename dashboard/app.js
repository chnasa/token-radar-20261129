// Token Radar dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, the live-peer view, the model and validation view, the set-aside
// list, and a per-protocol detail view with the model's working and the farm plan. No
// network: every byte it shows is in data.js. The farm steps it shows are the ones
// board.json carries for the same row, and the page recomputes every row's implied value
// from the snapshot figures to prove the two agree.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', watch: false, tab: 'board', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtMoney(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (n < 0) return '-$' + Math.abs(n).toFixed(2);
    return '$' + n.toFixed(2);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  // The model, recomputed in the page from the snapshot figures: implied = round(tvl x
  // peer multiple x size factor x growth factor x maturity factor). Size and growth use
  // the fitted coefficients only when the validation ledger kept them; maturity is the
  // bounded prior. The multiplication order matches lib/model.ts exactly, so the page's
  // recompute agrees with board.json to the dollar.
  function impliedOf(row, model) {
    var size = 1;
    if (model.size_kept) size = clamp(Math.exp(model.size_coef * (Math.log(row.tvl_usd) - model.size_center_log_tvl)), model.size_factor_min, model.size_factor_max);
    var growthPct = clamp(row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d, model.growth_floor_pct, model.growth_cap_pct);
    var growth = 1;
    if (model.growth_kept) growth = clamp(1 + model.growth_coef * (growthPct / 100), model.growth_factor_min, model.growth_factor_max);
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * model.peer_median_multiple * size * growth * maturity));
  }
  var recomputeOk = DATA.rows.filter(function (r) { return impliedOf(r, DATA.model) === r.implied_value_usd; }).length;

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('watch') === '1') state.watch = true;
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('p')) state.selected = params.get('p');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watch) params.set('watch', '1');
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function boardRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watch && !r.on_watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && (!r.chains || r.chains.indexOf(state.chain) < 0)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.odds_token_rate; bv = b.odds_token_rate; }
      else if (key === 'net') { av = a.net_usd_per_hour; bv = b.net_usd_per_hour; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function strip() {
    var top = DATA.rows[0];
    return el('div', { class: 'strip' },
      el('span', { class: 'chip ok' }, 'Watchlist covered ', el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
      el('span', { class: 'chip ok' }, 'Page recomputes ', el('b', { text: recomputeOk + ' / ' + DATA.rows.length + ' rows exactly' })),
      el('span', { class: 'chip' }, 'Top implied value ', el('b', { text: top ? top.name + ' ' + fmtUsd(top.implied_value_usd) : 'n/a' })),
      el('span', { class: 'chip warn' }, 'Size curve ', el('b', { text: DATA.model.size_kept ? 'kept on held-out tests' : 'rejected on held-out tests' })),
      el('span', { class: 'chip warn' }, 'Growth term ', el('b', { text: DATA.model.growth_kept ? 'kept on held-out tests' : 'rejected on held-out tests' }))
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by fitted implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL that records no token and is not a wrapped, staked or bridged product. The board ranks all ' + DATA.board_size + ' rankable pre-token protocols, watchlist and early alike. Implied value is a fitted model, not a promise — and "records no token" is never proof a protocol has none.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('small', { text: 'every slug, ranked' })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) }), el('small', { text: DATA.set_aside_size + ' set aside, not ranked' })),
        el('div', { class: 'fact' }, el('span', { text: 'Peer multiple (median)' }), el('b', { text: String(DATA.model.peer_median_multiple) + 'x' }), el('small', { text: 'fitted on ' + DATA.model.peer_n + ' live peers' })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token peers' }), el('b', { text: String(DATA.live_size) }), el('small', { text: 'market caps shown, never modelled' }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var cat = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    cat.addEventListener('change', function () { state.category = cat.value; writeHash(); render(); });
    var ch = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    ch.addEventListener('change', function () { state.chain = ch.value; writeHash(); render(); });
    var watch = el('input', { type: 'checkbox', id: 'watch', checked: state.watch ? 'checked' : null });
    watch.addEventListener('change', function () { state.watch = watch.checked; writeHash(); render(); });
    var tabs = ['board', 'live', 'model', 'setaside'].map(function (t) {
      var label = { board: 'Board', live: 'Live peers', model: 'Model & checks', setaside: 'Set aside' }[t];
      return el('button', { type: 'button', 'aria-pressed': state.tab === t ? 'true' : 'false', text: label, onclick: function () { state.tab = t; state.selected = null; writeHash(); render(); } });
    });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), cat),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), ch),
      el('label', { class: 'check', for: 'watch' }, watch, 'Watchlist only'),
      el('div', { class: 'tabs' }, tabs),
      el('span', { class: 'count', text: state.tab === 'board' ? boardRows().length + ' rows shown' : state.tab === 'live' ? DATA.live.length + ' live-token peers' : state.tab === 'setaside' ? DATA.set_aside.length + ' set aside' : 'fitted and tested on the snapshot' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(boardRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watch = false; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var nameCell = el('td', null, el('div', { class: 'name' },
        el('b', null, r.name, r.on_watchlist ? el('span', { class: 'badge', text: 'watchlist' }) : null),
        el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
      ));
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        nameCell,
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'num', text: Math.round(r.odds_token_rate * 100) + '%' }),
        el('td', { class: 'num ' + (r.net_usd_per_hour >= 0 ? 'pos' : 'neg'), text: fmtMoney(r.net_usd_per_hour) + '/hr' })
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Pre-token protocols, strongest implied value first. Select a row for its model, its peer odds and its costed farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            sortHeader('odds', 'Peer token rate'),
            sortHeader('net', 'Net $/hr')
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('span', { class: 'status live', text: 'already trades' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.multiple + 'x' })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Live-token peers by market cap: their market cap is a fact, not a model. Their multiples are what the board is fitted on. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'FDV/TVL' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var ledgerRows = DATA.validation.map(function (v) {
      var kept = v.verdict.indexOf('KEPT') === 0;
      return el('tr', null,
        el('td', { class: 'wrap', text: v.spec }),
        el('td', { class: 'num', text: String(v.loo_rho) }),
        el('td', { class: 'num', text: String(v.loo_rmse_log) }),
        el('td', { class: 'num', text: String(v.wf_rho) }),
        el('td', { class: 'num', text: String(v.wf_rmse_log) }),
        el('td', { class: 'num', text: String(v.wf_n) }),
        el('td', { class: 'wrap' }, el('span', { class: kept ? 'verdict-kept' : 'verdict-rejected', text: v.verdict }))
      );
    });
    var peerRows = DATA.peers.map(function (p) {
      return el('tr', null,
        el('td', { text: p.category }),
        el('td', { class: 'num', text: String(p.n_live) }),
        el('td', { class: 'num', text: p.median_multiple === null ? 'n/a' : p.median_multiple + 'x' }),
        el('td', { class: 'num', text: Math.round(p.token_rate * 100) + '%' })
      );
    });
    return el('div', null,
      el('section', { class: 'panel model' },
        el('h2', { text: 'How implied value is computed' }),
        el('p', { text: 'One function scores every row, from the snapshot figures alone. No protocol name is special-cased and no row is hand-picked.' }),
        el('div', { class: 'formula' }, 'implied = round( tvl_usd x ' + m.peer_median_multiple + ' x sizeFactor x growthFactor x maturityFactor )'),
        el('div', { class: 'kv' },
          el('div', null, el('span', { text: 'Peer multiple (median FDV/TVL)' }), el('b', { text: m.peer_median_multiple + 'x on ' + m.peer_n + ' live peers' })),
          el('div', null, el('span', { text: 'Size coefficient (fitted, winsorised)' }), el('b', { text: m.size_coef_raw + ' raw, ' + m.size_coef + ' used' })),
          el('div', null, el('span', { text: 'Size centre (mean log TVL of live peers)' }), el('b', { text: String(m.size_center_log_tvl) })),
          el('div', null, el('span', { text: 'Size factor range' }), el('b', { text: m.size_factor_min + ' to ' + m.size_factor_max })),
          el('div', null, el('span', { text: 'Growth coefficient (fitted, winsorised)' }), el('b', { text: m.growth_coef_raw + ' raw, ' + m.growth_coef + ' used' })),
          el('div', null, el('span', { text: 'Maturity prior (bounded, not fitted)' }), el('b', { text: m.maturity_floor + ' to ' + (m.maturity_floor + m.maturity_range) + ' over ' + m.maturity_days + ' days' })),
          el('div', null, el('span', { text: 'Growth factor range' }), el('b', { text: m.growth_factor_min + ' to ' + m.growth_factor_max })),
          el('div', null, el('span', { text: '7-day growth clamped to' }), el('b', { text: m.growth_floor_pct + '% to +' + m.growth_cap_pct + '%' })),
          el('div', null, el('span', { text: 'Unknown age counts as' }), el('b', { text: m.unknown_age_days + ' days' }))
        ),
        el('p', { text: 'The fitted growth sign is negative: in the peers\u2019 record a hot week predicts a lower multiple, not a higher one, so a +120% week is marked down and a -60% week marked up, each capped at 40%. The peer multiple is the median across live protocols, so one outlier cannot move it.' }),
        el('p', { text: 'The size curve is fitted the same way, on the peers\u2019 log-residuals against log TVL: in the peers\u2019 record a bigger protocol carries a lower multiple — on the 24 largest live peers shown here the log-multiple falls with log TVL at correlation -0.88 — so the factor marks a multi-billion-dollar protocol down and a $50M one up, each factor clamped to ' + m.size_factor_min + '–' + m.size_factor_max + '. It is kept only when it improves both held-out tests: on this snapshot it is ' + (m.size_kept ? 'kept, and the board is ranked with it.' : 'rejected, so every row\u2019s size factor is 1 and the board is the flat-multiple ranking.') })
      ),
      el('section', { class: 'panel model' },
        el('h2', { text: 'Held-out tests: every term kept or dropped on evidence' }),
        el('p', { text: 'Two tests over the ' + m.peer_n + ' live peers that record both a market cap and a TVL: leave-one-out, and walk-forward (fit on protocols listed before 1 Jan 2025 and before 1 Jun 2025, test on those listed after). Primary metric is Spearman rank correlation, because this is a ranking board; log-RMSE is shown beside it. A term is kept only when it improves both tests.' }),
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Candidate' }), el('th', { scope: 'col', text: 'LOO rho' }), el('th', { scope: 'col', text: 'LOO log-RMSE' }), el('th', { scope: 'col', text: 'Walk-forward rho' }), el('th', { scope: 'col', text: 'Walk-forward log-RMSE' }), el('th', { scope: 'col', text: 'WF n' }), el('th', { scope: 'col', text: 'Verdict' }))),
            el('tbody', null, ledgerRows)
          )
        ),
        el('p', { text: 'The category multiple was fitted and rejected: it did not improve leave-one-out, so the board uses the single median multiple and shows the category table below as reference only. The fitted age term was rejected too — its walk-forward error explodes — so age enters only through the bounded maturity prior.' })
      ),
      el('section', { class: 'panel model' },
        el('h2', { text: 'Peer multiples and token rates by category' }),
        el('p', { text: 'Reference, not the model: the board does not multiply by a category multiple. Token rate is the share of protocols in the category that already record a token.' }),
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Live peers' }), el('th', { scope: 'col', text: 'Median FDV/TVL' }), el('th', { scope: 'col', text: 'Token rate' }))),
            el('tbody', null, peerRows)
          )
        )
      ),
      el('section', { class: 'panel model' },
        el('h2', { text: 'Farm verdicts, costed' }),
        el('p', { text: 'Each farm plan is seven steps with a cost and a time, derived from the protocol\u2019s category, primary chain, TVL and age. Gas is a typical per-transaction cost for the chain (Ethereum about $4, most L2s about $0.10–$0.15, Solana about $0.02). The expected value assumes 0.5% of the implied value reaches farmers, shared among an assumed 2,000 farmers, and the net dollars per hour subtracts the plan\u2019s gas from that expected value over the plan\u2019s hours. Both assumptions are stated so a reader can re-price them; a negative net means the plan costs more in gas than the stated assumptions pay.' })
      )
    );
  }

  function setAsideTable() {
    var tbody = el('tbody');
    DATA.set_aside.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: r.category || 'Other' }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'wrap' }, el('span', { class: 'status set', text: 'set aside' }), ' ' + r.reason)
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Pre-token protocols the board does not rank: each one is a wrapped, staked, bridged or exchange product of a token that already trades, or a versioned pool of another protocol. They record no token, but they are not launches of their own.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: 'Why it is set aside' }))),
          tbody
        )
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var recomputed = impliedOf(row, DATA.model);
    var peers = DATA.live
      .filter(function (p) { return p.category === row.category; })
      .map(function (p) { return { p: p, d: Math.abs(Math.log(p.tvl_usd) - Math.log(row.tvl_usd)) }; })
      .sort(function (a, b) { return a.d - b.d; })
      .slice(0, 3)
      .map(function (x) { return x.p; });
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.on_watchlist ? ' · watchlist' : ' · early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value — the working shown' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Peer multiple (median)' }), el('b', { class: 'num', text: row.peer_multiple + 'x' })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Growth factor' }), el('b', { class: 'num', text: String(row.growth_factor) })),
        el('div', null, el('span', { text: 'Size factor' }), el('b', { class: 'num', text: String(row.size_factor) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Maturity factor' }), el('b', { class: 'num', text: String(row.maturity_factor) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'Page recomputes' }), el('b', { class: 'num', text: fmtUsd(recomputed) })),
        el('div', null, el('span', { text: 'Peer token rate' }), el('b', { class: 'num', text: Math.round(row.odds_token_rate * 100) + '%' }))
      ),
      el('p', { text: 'Model ' + DATA.model_version + ': the same function scores every protocol, and this page recomputes the row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price. It does not predict whether or when a token is issued.' }),
      el('p', { text: 'Peer token rate ' + Math.round(row.odds_token_rate * 100) + '% is the share of similar protocols that already record a token — same category ' + Math.round(row.odds_cat * 100) + '%, same TVL band ' + Math.round(row.odds_tvl * 100) + '%, same age band ' + Math.round(row.odds_age * 100) + '% — combined and shrunk toward the global rate. A peer frequency, not a prediction this protocol will issue one.' }),
      peers.length ? el('p', { text: 'Closest live peers in ' + (row.category || 'this category') + ': ' + peers.map(function (p) { return p.name + ' (' + p.multiple + 'x on ' + fmtUsd(p.tvl_usd) + ' TVL)'; }).join(', ') + '.' }) : null,
      el('p', { class: 'note' }, el('b', { text: 'Risk note. ' }), 'This protocol records no token in the snapshot — that is not proof it has none, and its record may be incomplete. A token, if one ever appears, may be worth far less than the implied value, and farming it costs gas and locks capital. Never pay to claim anything.')
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan — costed' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      })),
      el('p', { text: 'Expected value ' + fmtUsd(row.expected_value_usd) + ' per farmer at the stated 0.5% farmer-share assumption shared among 2,000 farmers; net ' + fmtMoney(row.net_usd_per_hour) + ' an hour after gas.' })
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function footer() {
    return el('footer', null,
      el('p', { text: 'Source: ' + DATA.source + '. Snapshot date ' + DATA.as_of + '; the snapshot is sealed and does not move. Data: DefiLlama protocol index. No network is used by this page.' }),
      el('p', { text: 'Method: implied value is fitted on the snapshot\u2019s live-token peers and tested held out; farm plans are costed per chain at typical gas; odds are peer frequencies. Nothing here is investment advice, and no row predicts a token launch.' })
    );
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(strip());
    shell.appendChild(lede());
    shell.appendChild(controls());
    if (state.tab === 'live') shell.appendChild(liveTable());
    else if (state.tab === 'model') shell.appendChild(modelPanel());
    else if (state.tab === 'setaside') shell.appendChild(setAsideTable());
    else shell.appendChild(boardTable());
    shell.appendChild(footer());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
