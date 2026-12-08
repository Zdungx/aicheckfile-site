/* Bộ tính nhẩm chi phí cắt ván CNC + ra file theo số tấm (đơn giá xác nhận 120.000 đ/tấm). */
(function () {
  var root = document.getElementById('tinh-nham');
  if (!root) return;

  var unitPrice = parseInt(root.getAttribute('data-unit-price'), 10) || 120000;
  var MIN_SHEETS = 1;
  var MAX_SHEETS = 9999;

  var input = document.getElementById('calc-sheets');
  var btnDec = document.getElementById('calc-dec');
  var btnInc = document.getElementById('calc-inc');
  var outTotal = document.getElementById('calc-total');
  var outFormula = document.getElementById('calc-formula');
  var outHint = document.getElementById('calc-hint');
  var leadLink = document.getElementById('calc-to-lead');
  var chips = root.querySelectorAll('[data-calc-preset]');

  if (!input || !outTotal || !outFormula) return;

  function fmtInt(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function fmtVnd(n) {
    return fmtInt(n) + ' đ';
  }

  function setChips(activeVal) {
    for (var i = 0; i < chips.length; i++) {
      var val = parseInt(chips[i].getAttribute('data-calc-preset'), 10);
      var on = activeVal !== null && val === activeVal;
      chips[i].classList.toggle('is-active', on);
      chips[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function currentValidSheets() {
    var raw = String(input.value || '').trim();
    if (!raw) return null;
    if (!/^\d+$/.test(raw)) return null;
    var n = parseInt(raw, 10);
    if (!isFinite(n) || n < MIN_SHEETS || n > MAX_SHEETS) return null;
    return n;
  }

  function render() {
    var raw = String(input.value || '').trim();
    if (!raw) {
      outTotal.textContent = '0 đ';
      outFormula.textContent = 'Nhập số tấm từ 1 trở lên để xem mức tạm tính.';
      if (outHint) outHint.textContent = '';
      if (btnDec) btnDec.disabled = true;
      if (btnInc) btnInc.disabled = false;
      setChips(null);
      return;
    }

    var num = Number(raw);
    if (!isFinite(num) || num < MIN_SHEETS) {
      outTotal.textContent = '0 đ';
      outFormula.textContent = 'Nhập số tấm từ 1 trở lên để xem mức tạm tính.';
      if (outHint) outHint.textContent = 'Vui lòng nhập số tấm là số nguyên từ 1 trở lên.';
      if (btnDec) btnDec.disabled = true;
      if (btnInc) btnInc.disabled = false;
      setChips(null);
      return;
    }

    var isInt = /^\d+$/.test(raw);
    var n = isInt ? parseInt(raw, 10) : Math.floor(num);

    if (n > MAX_SHEETS) {
      n = MAX_SHEETS;
      var cappedTotal = n * unitPrice;
      outTotal.textContent = fmtVnd(cappedTotal);
      outFormula.textContent = fmtInt(n) + ' tấm × ' + fmtVnd(unitPrice) + '/tấm (cắt CNC + ra file)';
      if (outHint) outHint.textContent = 'Đơn trên 9.999 tấm vui lòng gửi file qua Zalo 0345.313.289 để báo chính xác.';
      if (btnDec) btnDec.disabled = false;
      if (btnInc) btnInc.disabled = true;
      setChips(null);
      return;
    }

    var total = n * unitPrice;
    outTotal.textContent = fmtVnd(total);
    outFormula.textContent = fmtInt(n) + ' tấm × ' + fmtVnd(unitPrice) + '/tấm (cắt CNC + ra file)';
    if (outHint) {
      outHint.textContent = isInt ? '' : 'Đang tính theo phần nguyên (' + fmtInt(n) + ' tấm).';
    }
    if (btnDec) btnDec.disabled = n <= MIN_SHEETS;
    if (btnInc) btnInc.disabled = n >= MAX_SHEETS;
    setChips(n);
  }

  function setSheets(val) {
    var n = Math.max(MIN_SHEETS, Math.min(MAX_SHEETS, val));
    input.value = String(n);
    render();
  }

  input.addEventListener('input', render);
  input.addEventListener('change', function () {
    var raw = String(input.value || '').trim();
    if (!raw) {
      render();
      return;
    }
    var num = Math.floor(Number(raw));
    if (!isFinite(num) || num < MIN_SHEETS) {
      setSheets(MIN_SHEETS);
    } else if (num > MAX_SHEETS) {
      setSheets(MAX_SHEETS);
    } else {
      setSheets(num);
    }
  });

  if (btnDec) {
    btnDec.addEventListener('click', function () {
      var cur = currentValidSheets();
      if (cur === null) {
        var rawNum = Math.floor(Number(input.value));
        cur = isFinite(rawNum) && rawNum > MIN_SHEETS ? Math.min(MAX_SHEETS, rawNum) : MIN_SHEETS + 1;
      }
      setSheets(cur - 1);
    });
  }

  if (btnInc) {
    btnInc.addEventListener('click', function () {
      var cur = currentValidSheets();
      if (cur === null) {
        var rawNum = Math.floor(Number(input.value));
        cur = isFinite(rawNum) && rawNum >= MIN_SHEETS ? Math.min(MAX_SHEETS, rawNum) : 0;
      }
      setSheets(cur + 1);
    });
  }

  for (var i = 0; i < chips.length; i++) {
    chips[i].addEventListener('click', function () {
      var v = parseInt(this.getAttribute('data-calc-preset'), 10);
      if (isFinite(v)) setSheets(v);
    });
  }

  if (leadLink) {
    leadLink.addEventListener('click', function () {
      var n = currentValidSheets();
      if (n === null) return;
      var sec = document.getElementById('de-lai-so');
      if (!sec) return;
      var msgEl = sec.querySelector('textarea[name="message"]');
      if (msgEl && (!msgEl.value.trim() || msgEl.getAttribute('data-calc-filled') === '1')) {
        msgEl.value = 'Dự kiến cắt khoảng ' + fmtInt(n) + ' tấm ván (tạm tính ' + fmtVnd(n * unitPrice) + '), cần báo giá chính xác.';
        msgEl.setAttribute('data-calc-filled', '1');
      }
    });
  }

  render();
})();
