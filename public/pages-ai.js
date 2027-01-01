/* دكان ERP — Smart AI Assistant (server-side Gemini) & Owner WhatsApp Notifications. */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, toast, icon } = DK;
  const P = (window.DKP = window.DKP || {});
  const { help, empty, sdt } = P.util;
  const err = (e) => (e && e.message) || 'حدث خطأ غير متوقع';

  // ------------------------------------------------------------------ assistant
  P.assistant = async function (main) {
    main.innerHTML = `<div class="page stack"><div class="skel" style="height:64px"></div><div class="skel" style="height:180px"></div></div>`;
    const { forecast, anomalies, actions = [] } = await api('/api/insights');
    const geminiReady = Boolean(DK.B?.geminiReady);
    const LEVEL = { bad: 'bad', warn: 'warn', info: 'info' };

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>المساعد الذكي وتحليل المبيعات</h1>
          <p class="muted small" style="margin:0">اسأل بيانات محلك بالعربي واحصل على توصيات عملية فورية وتوقعات للنواقص.</p>
        </div>
        <span class="pill ${geminiReady ? 'good' : 'info'}">${geminiReady ? 'تحليل ذكي عبر الخادم' : 'تحليل محلي سريع'}</span>
      </div>

      <div class="card stack">
        <form id="af" class="row" style="flex-wrap:wrap">
          <input name="q" id="aq" placeholder="مثال: ما أفضل الأصناف ربحًا وماذا أطلب هذا الأسبوع؟" style="flex:1;min-width:220px" maxlength="500" required>
          <button class="btn primary" type="submit" id="ask-btn">تحليل الآن</button>
        </form>
        <div class="chips">
          ${[
            'اعمل إيه النهارده؟',
            'إيه اللي هيخلص قريب؟',
            'أكتر منتج ربحًا',
            'أكتر عميل شراءً',
            'اقترح عرض لزيادة المبيعات',
            'الديون المستحقة',
            'الربح الشهر ده',
            'الطلبات المفتوحة',
          ].map((x) => `<button class="btn sm" type="button" data-s="${esc(x)}">${esc(x)}</button>`).join('')}
        </div>
        <div id="ans" class="card flat" style="display:none"></div>
      </div>

      <div class="grid2">
        <div class="card stack">
          <h2 style="margin:0">توصيات فورية لليوم</h2>
          ${actions.length ? actions.map((a) => `<div class="alert ${LEVEL[a.level] || 'info'} row" style="gap:8px">
            <span class="grow">${esc(a.text)}</span>
            ${a.phone ? `<a class="btn xs" target="_blank" rel="noopener" href="${esc(DK.waLink(a.phone, 'أهلاً، ' + (a.kind === 'debt' ? 'تذكير لطيف بحسابك لدينا. شكرًا لتعاملك معنا.' : 'وحشتنا! جهزنالك عروض جديدة مميزة.')))}">واتساب</a>` : ''}
            ${a.page ? `<a class="btn xs" href="#${esc(a.page)}">فتح</a>` : ''}
          </div>`).join('') : '<p class="muted small" style="margin:0">كل الأمور تسير بشكل ممتاز ولا توجد تنبيهات عاجلة.</p>'}
        </div>

        <div class="card stack">
          <h2 style="margin:0">ملاحظات وأنماط غير معتادة</h2>
          ${anomalies.length ? anomalies.map((a) => `<div class="alert ${LEVEL[a.level] || 'info'}">${esc(a.text)}</div>`).join('') : '<p class="muted small" style="margin:0">لا توجد مؤشرات غير طبيعية خلال آخر 30 يومًا.</p>'}
        </div>
      </div>

      <div class="card stack">
        <div class="row">
          <div>
            <h2 style="margin:0">توقع نواقص المخزون</h2>
            <p class="muted small" style="margin:2px 0 0">محسوب وفق سرعة البيع خلال آخر 28 يومًا، والكمية المقترحة تكفي 30 يومًا.</p>
          </div>
          <span class="spacer"></span>
          <a class="btn sm soft" href="#po">فتح أوامر الشراء</a>
        </div>
        ${forecast.length ? `<div class="table-wrap"><table>
          <thead><tr><th>الصنف</th><th>الرصيد الحالي</th><th>معدل البيع/يوم</th><th>يكفي لـ</th><th>كمية الطلب المقترحة</th></tr></thead>
          <tbody>${forecast.map((f) => `<tr>
            <td><b>${esc(f.name)}</b></td>
            <td class="num">${num(f.stock)}</td>
            <td class="num">${num(f.perDay)}</td>
            <td class="num"><span class="pill ${f.daysLeft <= 3 ? 'bad' : f.daysLeft <= 7 ? 'warn' : 'info'}">${num(f.daysLeft)} يوم</span></td>
            <td class="num"><b>${num(f.suggestQty)}</b></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted small" style="margin:0">لا توجد أصناف مهددة بالنفاد خلال الأسابيع الثلاثة القادمة.</p>'}
      </div>
    </div>`;

    const ask = async (q) => {
      const a = $('#ans', main);
      const btn = $('#ask-btn', main);
      a.style.display = 'grid';
      a.style.gap = '6px';
      a.innerHTML = `<div class="skel" style="height:18px;width:70%"></div><div class="skel" style="height:18px;width:90%"></div>`;
      btn.disabled = true;
      try {
        const r = await api('/api/ai/ask', { method: 'POST', body: { question: q } });
        const sourceBadge = r.via === 'gemini' ? '<span class="pill good">تحليل ذكي</span>' : '<span class="pill info">من بيانات المحل المباشرة</span>';
        a.innerHTML = `<div class="row">${sourceBadge}</div><div style="white-space:pre-wrap;color:var(--ink);font-size:0.95rem;line-height:1.7">${esc(r.answer)}</div>`;
      } catch (e) {
        a.innerHTML = `<div class="err">${esc(err(e))}</div>`;
      } finally {
        btn.disabled = false;
      }
    };
    $('#af', main).onsubmit = (e) => { e.preventDefault(); ask($('#aq', main).value); };
    $$('[data-s]', main).forEach((b) => (b.onclick = () => { $('#aq', main).value = b.dataset.s; ask(b.dataset.s); }));
  };

  // ------------------------------------------------------------------ notifications
  const DAYS = [['Sat', 'السبت'], ['Sun', 'الأحد'], ['Mon', 'الاتنين'], ['Tue', 'الثلاثاء'], ['Wed', 'الأربعاء'], ['Thu', 'الخميس'], ['Fri', 'الجمعة']];
  const ST = { sent: ['أُرسلت', 'good'], pending: ['قيد الانتظار', 'warn'], failed: ['فشلت', 'bad'] };
  P.notify = async function (main) {
    const [{ settings: s }, { inbox }] = await Promise.all([api('/api/notify/settings'), api('/api/notify/inbox')]);
    const ev = s.events;
    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>التنبيهات وتقارير واتساب</h1>
          <p class="muted small" style="margin:0">إشعارات تلقائية وتقارير دورية تصل للمالك أو المدير عبر واتساب.</p>
        </div>
      </div>
      ${help('كيف تعمل التنبيهات؟', [
        '<b>رابط واتساب المباشر:</b> يجهز النظام نص التقرير وتضغط «فتح واتساب» للإرسال فورًا بدون أي إعدادات معقدة.',
        '<b>واتساب Business API:</b> يرسل التنبيهات والتقارير تلقائيًا عند ضبط بيانات التكامل على الخادم.',
      ])}
      <form id="nf" class="card stack">
        <h2 style="margin:0">إعدادات التنبيهات</h2>
        <div class="grid2">
          <label class="field">رقم واتساب المالك<input name="ownerPhone" class="ltr" inputmode="tel" placeholder="مثال: 01012345678" value="${esc(s.ownerPhone)}"></label>
          <label class="field">رقم واتساب المدير (اختياري)<input name="managerPhone" class="ltr" inputmode="tel" placeholder="تصله نفس التنبيهات" value="${esc(s.managerPhone || '')}"></label>
        </div>
        <div class="field"><span>طريقة الإرسال</span><div class="modes">
          <label class="chip-check"><input type="radio" name="mode" value="link" ${s.mode !== 'api' ? 'checked' : ''}><span>رابط واتساب (بسيط)</span></label>
          <label class="chip-check"><input type="radio" name="mode" value="api" ${s.mode === 'api' ? 'checked' : ''}><span>Business API (تلقائي)</span></label>
        </div></div>
        <div class="field"><span>التنبيهات المفعّلة</span><div class="modes">
          ${[
            ['instant', 'تنبيهات فورية (خصم كبير، مرتجع، عجز وردية)'],
            ['stock', 'نقص مخزون'],
            ['weekly', 'تقرير أسبوعي'],
            ['monthly', 'تقرير شهري'],
            ['orders', 'طلب معلق أو متأخر'],
            ['anomaly', 'أنماط غير معتادة'],
            ['debts', 'ديون متأخرة (يوميًا)'],
            ['expiry', 'قرب انتهاء الصلاحية'],
          ].map(([k, l]) => `<label class="chip-check"><input type="checkbox" name="ev_${k}" ${ev[k] ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        </div></div>
        <div class="grid3">
          <label class="field">ساعة التقارير<input name="hour" type="number" min="0" max="23" value="${s.hour}"></label>
          <label class="field">يوم التقرير الأسبوعي<select name="weeklyDay">${DAYS.map(([k, l]) => `<option value="${k}" ${s.weeklyDay === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="field">تنبيه الخصم الكبير من (%)<input name="bigDiscountPct" type="number" min="1" max="100" value="${s.bigDiscountPct}"></label>
        </div>
        <label class="row" style="gap:8px"><input type="checkbox" name="aiSummary" ${s.aiSummary ? 'checked' : ''}> تضمين ملخص تنفيذي ذكي في نهاية التقارير</label>
        <div class="err" id="ne"></div>
        <div class="row" style="flex-wrap:wrap">
          <button class="btn primary" type="submit">حفظ الإعدادات</button>
          <button class="btn" id="nt" type="button">رسالة تجربة</button>
          <button class="btn" data-r="weekly" type="button">تقرير الأسبوع</button>
          <button class="btn" data-r="monthly" type="button">تقرير الشهر</button>
          <button class="btn" data-r="daily" type="button">تقرير اليوم</button>
        </div>
      </form>
      <div class="card stack">
        <h2 style="margin:0">صندوق الرسائل</h2>
        ${inbox.length ? inbox.slice(0, 40).map((n) => {
          const st = ST[n.status] || ST.pending;
          const link = n.status !== 'sent' && s.ownerPhone ? DK.waLink(s.ownerPhone, `*${n.title}*\n${n.text}`) : '';
          return `<div class="card flat stack" style="gap:6px">
            <div class="row"><b>${esc(n.title)}</b><span class="pill ${st[1]}">${st[0]}</span><span class="spacer"></span><span class="xs muted">${sdt(n.at)}</span></div>
            <div style="white-space:pre-wrap" class="small">${esc(n.text)}</div>
            ${n.error ? `<div class="err">${esc(n.error)}</div>` : ''}
            ${link ? `<div class="row"><a class="btn sm primary" target="_blank" rel="noopener" href="${esc(link)}" data-done="${esc(n.id)}">${icon('chat')} فتح واتساب</a></div>` : ''}
          </div>`;
        }).join('') : empty('لا توجد رسائل بعد', 'التنبيهات والتقارير الدورية ستظهر هنا فور صدورها.')}
      </div>
    </div>`;

    const f = $('#nf', main);
    const save = async () => {
      const body = {
        ownerPhone: f.ownerPhone.value,
        managerPhone: f.managerPhone.value,
        mode: f.mode.value,
        hour: f.hour.value,
        weeklyDay: f.weeklyDay.value,
        bigDiscountPct: f.bigDiscountPct.value,
        aiSummary: f.aiSummary.checked,
        events: Object.fromEntries(['instant', 'stock', 'weekly', 'monthly', 'orders', 'anomaly', 'debts', 'expiry'].map((k) => [k, f['ev_' + k].checked])),
      };
      await api('/api/notify/settings', { method: 'PUT', body });
    };
    f.onsubmit = async (e) => { e.preventDefault(); try { await save(); toast('تم حفظ الإعدادات'); P.notify(main); } catch (x) { $('#ne', main).textContent = err(x); } };
    const run = (fn) => async (e) => {
      e.currentTarget.disabled = true;
      try {
        await save();
        const r = await fn();
        const n = r.notification;
        toast(n?.status === 'sent' ? 'تم الإرسال عبر واتساب' : n?.status === 'failed' ? 'تعذر الإرسال: ' + n.error : 'تم تجهيز الرسالة في الصندوق');
        P.notify(main);
      } catch (x) { $('#ne', main).textContent = err(x); e.currentTarget.disabled = false; }
    };
    $('#nt', main).onclick = run(() => api('/api/notify/test', { method: 'POST', body: {} }));
    $$('[data-r]', main).forEach((b) => (b.onclick = run(() => api('/api/notify/report', { method: 'POST', body: { kind: b.dataset.r } }))));
    $$('[data-done]', main).forEach((a) => a.addEventListener('click', () => { api(`/api/notify/inbox/${a.dataset.done}/done`, { method: 'POST', body: {} }).catch(() => {}); }));
  };
})();
