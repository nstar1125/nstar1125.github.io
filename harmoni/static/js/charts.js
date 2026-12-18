// Bar panels for the Method figures. Each figure[data-chart] holds a table with the
// numbers; every column marked data-plot becomes one panel of horizontal bars, scaled
// from zero to that column's largest value. Hovering or focusing a bar lists all of the
// row's columns. Without this script the table is still there to read.
(() => {
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  document.body.append(tip);

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const unit = (th) => (th.dataset.unit === '%' ? '%' : ' ' + th.dataset.unit);

  function showTip(row, heads, at) {
    tip.replaceChildren(el('b', '', row.cells[0].textContent));
    heads.slice(1).forEach((th, i) => {
      const line = el('div');
      line.append(el('span', '', th.textContent), el('span', '', row.cells[i + 1].textContent + unit(th)));
      tip.append(line);
    });
    tip.hidden = false;
    const box = tip.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(at.x + 14, innerWidth - box.width - 8)) + 'px';
    tip.style.top = Math.max(8, Math.min(at.y + 14, innerHeight - box.height - 8)) + 'px';
  }

  for (const fig of document.querySelectorAll('figure[data-chart]')) {
    const heads = [...fig.querySelectorAll('thead th')];
    const rows = [...fig.querySelectorAll('tbody tr')];
    const panels = fig.querySelector('.panels');
    heads.forEach((th, col) => {
      if (!('plot' in th.dataset)) return;
      const values = rows.map((tr) => parseFloat(tr.cells[col].textContent));
      const max = Math.max(...values.filter((v) => !Number.isNaN(v)));
      const panel = el('div', 'panel');
      const title = el('p', 'panel-title', th.textContent + ' ');
      title.append(el('span', '', '(' + th.dataset.unit + ')'));
      panel.append(title);
      rows.forEach((tr, i) => {
        if (Number.isNaN(values[i])) return; // no result reported for this row
        const row = el('div', 'bar-row' + ('ours' in tr.dataset ? ' ours' : ''));
        row.tabIndex = 0;
        const line = el('div', 'bar-line');
        const bar = el('i', 'bar');
        bar.style.setProperty('--v', values[i] / max);
        line.append(bar, el('span', 'bar-val', tr.cells[col].textContent));
        row.append(el('div', 'bar-name', tr.cells[0].textContent), line);
        row.addEventListener('pointermove', (e) => showTip(tr, heads, { x: e.clientX, y: e.clientY }));
        row.addEventListener('pointerleave', () => (tip.hidden = true));
        row.addEventListener('focus', () => {
          const box = row.getBoundingClientRect();
          showTip(tr, heads, { x: box.left, y: box.bottom - 8 });
        });
        row.addEventListener('blur', () => (tip.hidden = true));
        panel.append(row);
      });
      panels.append(panel);
    });
  }
  addEventListener('scroll', () => (tip.hidden = true), { passive: true });
})();
