/* Dukkan ERP — Revenue-Driving CRM & Sales Growth Hub */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, toast, dialog, icon, waLink } = DK;
  const P = (window.DKP = window.DKP || {});
  const util = () => P.util || {};
  const money = (n) => `${num(n)} <span class="small muted">${esc(DK.B?.currency || 'جنيه')}</span>`;
  const sdate = (v) => (util().sdate ? util().sdate(v) : String(v || '').slice(0, 10));
  const errMsg = (e) => (e && e.message) || 'حدث خطأ غير متوقع';
  const TASK_LABELS = { call: 'اتصال', whatsapp: 'واتساب', visit: 'زيارة', collect: 'تحصيل', quote: 'عرض سعر' };
  const PRIO_TONE = { high: 'bad', medium: 'warn', low: 'info' };

  let activeTab = 'today';
  let segFilter = 'all';
  let segQuery = '';

  P.customer360 = async function (partyId, onChanged) {
    let data;
    try {
      data = await api(`/api/crm/growth/customer/${encodeURIComponent(partyId)}`);
    } catch (e) {
      return toast(errMsg(e));
    }
    const { party, rfm, recentSales, tasks, recommendations, crossSell, loyaltyLedger } = data;
    const d = dialog(
      `<div class="stack" style="gap:12px">
        <div class="row" style="align-items:flex-start;gap:10px">
          <div class="grow">
            <h2 style="margin:0">${esc(party.name)}</h2>
            <div class="small muted">${esc(party.phone || 'بدون هاتف')} · كود الإحالة: <b class="ltr">${esc(party.referralCode)}</b></div>
          </div>
          <span class="pill ${esc(rfm.tier?.tone || 'info')}">${esc(rfm.tier?.label || 'برونزي')}</span>
          <span class="pill ${rfm.optedOut ? 'bad' : 'good'}">${rfm.optedOut ? 'موقوف تسويقياً' : 'موافق للرسائل'}</span>
        </div>

        <div class="grid3">
          <div class="kpi"><span class="lbl2">الشريحة (RFM)</span><span class="val" style="font-size:1.05rem">${esc(rfm.segmentLabel)}</span><span class="sub">الدرجة ${rfm.rfmScore}/15 (R${rfm.rScore} F${rfm.fScore} M${rfm.mScore})</span></div>
          <div class="kpi good"><span class="lbl2">إجمالي المشتريات</span><span class="val" style="font-size:1.15rem">${money(rfm.totalSpent)}</span><span class="sub">${num(rfm.ordersCount)} فاتورة · متوسط ${num(rfm.avgTicket)}</span></div>
          <div class="kpi"><span class="lbl2">نقاط الولاء</span><span class="val" style="font-size:1.15rem">${num(party.points)}</span><span class="sub">${party.balance > 0 ? `مستحق عليه ${num(party.balance)}` : 'بدون مديونية'}</span></div>
        </div>

        <div class="card stack" style="gap:6px;background:var(--bg)">
          <b class="small">توصيات زيادة المبيعات مع هذا العميل</b>
          <ul style="margin:0;padding-inline-start:18px" class="small">
            ${recommendations.map((r) => `<li>${esc(r)}</li>`).join('')}
          </ul>
          ${crossSell.length ? `<div class="chips" style="margin-top:4px">${crossSell.map((x) => `<span class="pill info">مقترح: ${esc(x.name)} (${num(x.price)})</span>`).join('')}</div>` : ''}
        </div>

        <div class="row" style="flex-wrap:wrap;gap:6px">
          ${party.phone && !rfm.optedOut ? `<a class="btn sm primary" target="_blank" rel="noopener" href="${esc(waLink(party.phone, `أهلاً ${party.name}، يسعدنا تواصلك مع ${DK.B?.businessName || 'متجرنا'}.`))}">${icon('chat')} واتساب</a>` : ''}
          <button class="btn sm" id="c360Consent" type="button">${rfm.optedOut ? 'إعادة تفعيل الموافقة' : 'إيقاف الرسائل التسويقية'}</button>
          ${DK.owner() ? '<button class="btn sm soft" id="c360Pts" type="button">تعديل نقاط الولاء</button>' : ''}
          <button class="btn sm" id="c360Task" type="button">+ مهمة متابعة</button>
          <span class="spacer"></span>
          <button class="btn sm" data-close type="button">إغلاق</button>
        </div>

        <div class="grid2" style="gap:10px">
          <div class="card stack" style="gap:6px">
            <b class="small">آخر الفواتير (${recentSales.length})</b>
            ${recentSales.length ? recentSales.slice(0, 5).map((s) => `<div class="row small"><span>#${esc(s.no)} · ${sdate(s.at)}</span><span class="spacer"></span><b>${num(s.total)}</b></div>`).join('') : '<span class="small muted">لا توجد فواتير مسجلة بعد.</span>'}
          </div>
          <div class="card stack" style="gap:6px">
            <b class="small">سجل النقاط (${loyaltyLedger.length})</b>
            ${loyaltyLedger.length ? loyaltyLedger.slice(0, 5).map((l) => `<div class="row small"><span>${esc(l.note || l.kind)}</span><span class="spacer"></span><b style="color:${l.delta >= 0 ? 'var(--good)' : 'var(--bad)'}">${l.delta >= 0 ? '+' : ''}${num(l.delta)}</b></div>`).join('') : '<span class="small muted">لا توجد حركات نقاط بعد.</span>'}
          </div>
        </div>

        ${tasks.length ? `<div class="card stack" style="gap:6px"><b class="small">مهام المتابعة (${tasks.length})</b>${tasks.slice(0, 4).map((t) => `<div class="row small"><span class="pill ${t.status === 'done' ? 'good' : 'warn'}">${t.status === 'done' ? 'مكتملة' : 'مفتوحة'}</span><span>${esc(t.title)}</span><span class="spacer"></span><span class="muted">${esc(t.dueDate)}</span></div>`).join('')}</div>` : ''}
      </div>`,
      true
    );

    const cBtn = $('#c360Consent', d);
    if (cBtn) {
      cBtn.onclick = async () => {
        try {
          await api('/api/crm/growth/consent', {
            method: 'POST',
            body: { partyId: party.id, marketingConsent: rfm.optedOut, reason: rfm.optedOut ? 'إعادة تفعيل من ملف العميل' : 'طلب العميل' },
          });
          toast(rfm.optedOut ? 'تم تفعيل الموافقة على الرسائل' : 'تم إيقاف الرسائل التسويقية لهذا العميل');
          d.close();
          if (onChanged) onChanged();
          P.customer360(party.id, onChanged);
        } catch (e) {
          toast(errMsg(e));
        }
      };
    }

    const pBtn = $('#c360Pts', d);
    if (pBtn) {
      pBtn.onclick = async () => {
        const raw = await DK.promptDialog('أدخل عدد النقاط (+ لإضافة أو − لخصم):', '50', { title: 'تعديل نقاط الولاء', inputMode: 'numeric' });
        if (raw === null) return;
        const delta = Math.trunc(Number(raw) || 0);
        if (!delta) return toast('اكتب رقم غير صفر');
        try {
          await api('/api/crm/growth/loyalty/adjust', {
            method: 'POST',
            body: { partyId: party.id, delta, kind: delta > 0 ? 'bonus' : 'redeem', note: delta > 0 ? 'مكافأة عميل' : 'استبدال نقاط' },
          });
          toast('تم تحديث رصيد النقاط');
          d.close();
          if (onChanged) onChanged();
          P.customer360(party.id, onChanged);
        } catch (e) {
          toast(errMsg(e));
        }
      };
    }

    const tBtn = $('#c360Task', d);
    if (tBtn) {
      tBtn.onclick = async () => {
        const title = await DK.promptDialog('اكتب عنوان مهمة المتابعة:', `متابعة العميل ${party.name}`, { title: 'مهمة متابعة جديدة' });
        if (!title) return;
        try {
          await api('/api/crm/growth/tasks', { method: 'POST', body: { partyId: party.id, title, kind: 'whatsapp' } });
          toast('تمت إضافة المهمة');
          d.close();
          if (onChanged) onChanged();
          P.customer360(party.id, onChanged);
        } catch (e) {
          toast(errMsg(e));
        }
      };
    }
  };

  P.growth = async function (main) {
    main.innerHTML = DK.skeleton ? DK.skeleton(4) : '<div class="page">جاري التحميل...</div>';
    let overview;
    try {
      overview = await api('/api/crm/growth/overview');
    } catch (e) {
      main.innerHTML = `<div class="page"><div class="card empty"><b>تعذر تحميل مركز نمو المبيعات</b><p class="small muted">${esc(errMsg(e))}</p></div></div>`;
      return;
    }

    const k = overview.kpis || {};
    const tabBtn = (id, label) => `<button class="btn sm ${activeTab === id ? 'primary' : ''}" type="button" role="tab" data-gtab="${id}" aria-selected="${activeTab === id}">${label}</button>`;

    const header = `
      <div class="page-head">
        <div>
          <h1>نمو المبيعات وCRM</h1>
          <p class="muted small" style="margin:0">تقسيم العملاء تلقائياً (RFM)، استعادة الغائبين، حملات واتساب محكومة بالموافقة، وقياس العائد الفعلي.</p>
        </div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <span class="pill ${overview.withinQuietHours ? 'good' : 'warn'}">${overview.withinQuietHours ? 'وقت الإرسال متاح' : 'ساعات هدوء حالياً'}</span>
          <a class="btn sm" href="#deals">فرص البيع</a>
          <a class="btn sm" href="#quotes">عروض الأسعار</a>
        </div>
      </div>
      <div class="grid4" style="gap:10px">
        <div class="kpi good"><span class="lbl2">معدل تكرار الشراء</span><span class="val">${num(k.repeatRate)}%</span><span class="sub">كبار العملاء VIP: ${num(k.vipCount)}</span></div>
        <div class="kpi"><span class="lbl2">متوسط الفاتورة</span><span class="val">${money(k.avgOrderValue)}</span><span class="sub">صفقات راكدة: ${num(k.stuckDeals)} · مهام اليوم: ${num(k.openTasksToday)}</span></div>
        <div class="kpi ${k.atRiskCount > 0 ? 'warn' : ''}"><span class="lbl2">عملاء معرّضون للفقد</span><span class="val">${num(k.atRiskCount)}</span><span class="sub">إيراد معرض: ${num(k.atRiskRevenue)} · موقوفون: ${num(k.optedOutCount)}</span></div>
        <div class="kpi good"><span class="lbl2">عائد الحملات المنسوب</span><span class="val">${money(k.attributedCampaignRevenue)}</span><span class="sub">عدد الحملات: ${num(k.campaignsCount)}</span></div>
      </div>
      <div class="chips" role="tablist" style="flex-wrap:wrap;gap:6px">
        ${tabBtn('today', 'من أكلم اليوم؟')}
        ${tabBtn('segments', 'الشرائح والعملاء (RFM)')}
        ${tabBtn('campaigns', 'الحملات وقياس العائد')}
        ${tabBtn('tasks', 'مهام المتابعة')}
      </div>
    `;

    let bodyHtml = '';
    if (activeTab === 'today') {
      const actions = overview.nextBestActions || [];
      const pairs = overview.crossSellPairs || [];
      bodyHtml = `
        <div class="grid2" style="gap:12px;align-items:start">
          <div class="card stack" style="gap:8px">
            <div class="row"><h2 style="margin:0;font-size:1rem">أولويات اليوم لزيادة المبيعات (${actions.length})</h2></div>
            ${actions.length ? actions.map((a) => `
              <div class="row" style="gap:8px;padding:8px;border:1px solid var(--line);border-radius:10px;align-items:flex-start;flex-wrap:wrap">
                <div class="grow" style="min-width:180px">
                  <div class="row" style="gap:6px;flex-wrap:wrap"><span class="pill ${PRIO_TONE[a.priority] || 'info'}">${a.priority === 'high' ? 'عاجل' : a.priority === 'medium' ? 'متوسط' : 'عادي'}</span><b>${esc(a.title)}</b></div>
                  <div class="small muted">${esc(a.detail)}</div>
                </div>
                <div class="row" style="gap:4px;flex-wrap:wrap">
                  ${a.partyId ? `<button class="btn xs" type="button" data-open-360="${esc(a.partyId)}">ملف 360°</button>` : ''}
                  ${a.taskId ? `<button class="btn xs primary" type="button" data-done-task="${esc(a.taskId)}">إنهاء</button>` : ''}
                  ${a.phone ? `<a class="btn xs soft" target="_blank" rel="noopener" href="${esc(waLink(a.phone, `أهلاً، بنتابع معاك من ${DK.B?.businessName || 'متجرنا'}. ${a.title}`))}">واتساب</a>` : ''}
                  ${a.href ? `<a class="btn xs" href="${esc(a.href)}">${esc(a.actionLabel)}</a>` : ''}
                </div>
              </div>
            `).join('') : '<div class="empty small"><b>ممتاز — لا توجد إجراءات متأخرة حالياً</b>ابدأ بإنشاء حملة استعادة أو إضافة مهمة متابعة لعميل.</div>'}
          </div>
          <div class="card stack" style="gap:8px">
            <h2 style="margin:0;font-size:1rem">أصناف يُباع بعضها مع بعض (Cross-Sell)</h2>
            <p class="small muted" style="margin:0">تظهر هذه الاقتراحات تلقائياً داخل شاشة الكاشير لرفع متوسط الفاتورة.</p>
            ${pairs.length ? pairs.map((p) => `
              <div class="row" style="padding:8px;border:1px solid var(--line);border-radius:10px;gap:8px">
                <div class="grow" style="min-width:0">
                  <b>${esc(p.productA.name)} + ${esc(p.productB.name)}</b>
                  <div class="small muted">تكررا معاً ${num(p.count)} مرة · ثقة ${num(p.confidence)}%</div>
                </div>
                <span class="pill good" style="white-space:nowrap;flex-shrink:0">باقة مقترحة ${num(p.bundleSuggestedPrice)}</span>
              </div>
            `).join('') : '<div class="empty small"><b>لا توجد أزواج كافية بعد</b>ستظهر الاقتراحات تلقائياً بعد تسجيل فواتير متعددة الأصناف.</div>'}
          </div>
        </div>
      `;
    } else if (activeTab === 'segments') {
      const segRes = await api(`/api/crm/growth/segments?segment=${encodeURIComponent(segFilter)}&q=${encodeURIComponent(segQuery)}`);
      const segs = segRes.segments || [];
      const customers = segRes.customers || [];
      bodyHtml = `
        <div class="card stack" style="gap:10px">
          <div class="row" style="flex-wrap:wrap;gap:6px">
            <button class="btn xs ${segFilter === 'all' ? 'primary' : ''}" type="button" data-seg="all">الكل (${num(segRes.summary?.totalCustomers || 0)})</button>
            ${segs.map((s) => `<button class="btn xs ${segFilter === s.key ? 'primary' : ''}" type="button" data-seg="${esc(s.key)}">${esc(s.label)} (${num(s.count)})</button>`).join('')}
            <span class="spacer"></span>
            <input type="search" id="segQ" placeholder="بحث بالاسم أو الهاتف..." value="${esc(segQuery)}" style="max-width:220px;min-height:34px">
          </div>
          ${customers.length ? `<div class="table-wrap"><table><thead><tr><th>العميل</th><th>الشريحة</th><th>المستوى</th><th>الدرجة</th><th>المشتريات</th><th>الزيارات</th><th>آخر شراء</th><th>الحالة</th><th></th></tr></thead><tbody>
            ${customers.map((c) => `<tr>
              <td><b>${esc(c.name)}</b><div class="small muted">${esc(c.phone || '—')}</div></td>
              <td><span class="pill ${esc(segs.find((x) => x.key === c.segment)?.tone || 'info')}">${esc(c.segmentLabel)}</span></td>
              <td>${esc(c.tier?.label || 'برونزي')}</td>
              <td class="num">${c.rfmScore}/15</td>
              <td class="num">${num(c.totalSpent)}</td>
              <td class="num">${num(c.ordersCount)}</td>
              <td class="small">${c.daysSinceLast === null ? '—' : `منذ ${num(c.daysSinceLast)} يوم`}</td>
              <td><span class="pill ${c.optedOut ? 'bad' : 'good'}">${c.optedOut ? 'موقوف' : 'موافق'}</span></td>
              <td><button class="btn xs soft" type="button" data-open-360="${esc(c.id)}">ملف 360°</button></td>
            </tr>`).join('')}
          </tbody></table></div>` : '<div class="empty small">لا يوجد عملاء مطابقون لهذا الفلتر.</div>'}
        </div>
      `;
    } else if (activeTab === 'campaigns') {
      const campRes = await api('/api/crm/growth/campaigns');
      const campaigns = campRes.campaigns || [];
      const templates = campRes.templates || overview.templates || [];
      bodyHtml = `
        <div class="grid2" style="gap:12px;align-items:start">
          <form class="card stack" id="campForm" style="gap:8px">
            <h2 style="margin:0;font-size:1rem">إنشاء حملة استعادة أو ترويج</h2>
            <label class="field">قالب جاهز
              <select id="campTpl">
                <option value="">— اختر قالباً أو اكتب يدوياً —</option>
                ${templates.map((t) => `<option value="${esc(t.key)}">${esc(t.title)}</option>`).join('')}
              </select>
            </label>
            <label class="field">عنوان الحملة<input name="title" required maxlength="120" placeholder="مثال: عرض استعادة عملاء الشهر الماضي"></label>
            <div class="grid2">
              <label class="field">الشريحة المستهدفة
                <select name="segment">
                  <option value="at_risk">المعرّضون للفقد</option>
                  <option value="vip">VIP كبار العملاء</option>
                  <option value="dormant">الخاملون</option>
                  <option value="new">العملاء الجدد</option>
                  <option value="debtor">المستحق عليهم رصيد</option>
                  <option value="all">جميع العملاء الموافقين</option>
                </select>
              </label>
              <label class="field">كود كوبون مرتبط (اختياري)<input name="couponCode" class="ltr" maxlength="32" placeholder="WELCOME10"></label>
            </div>
            <label class="field">نص الرسالة (يدعم {{name}} و{{shop}} و{{coupon}} و{{balance}})<textarea name="body" rows="4" required maxlength="600" placeholder="اكتب رسالتك هنا..."></textarea></label>
            <p class="small muted" style="margin:0">يُستبعد تلقائياً أي عميل ألغى الاشتراك أو تجاوز السقف الأسبوعي (${num(overview.settings?.weeklyCap || 2)} رسالة).</p>
            <button class="btn primary" type="submit">إطلاق الحملة وحساب المستحقين</button>
          </form>
          <div class="card stack" style="gap:8px">
            <h2 style="margin:0;font-size:1rem">سجل الحملات وقياس العائد (${campaigns.length})</h2>
            ${campaigns.length ? campaigns.map((c) => `
              <div class="card stack" style="gap:6px;background:var(--bg)">
                <div class="row"><b>${esc(c.title)}</b><span class="spacer"></span><span class="pill ${c.status === 'active' ? 'good' : 'warn'}">${c.status === 'active' ? 'نشطة' : 'مجدولة (هدوء)'}</span></div>
                <div class="small muted">مستهدفون: ${num(c.roi?.targetedCount || 0)} · مستبعدون (إلغاء اشتراك: ${num(c.excluded?.optedOut || 0)} · سقف أسبوعي: ${num(c.excluded?.weeklyCapped || 0)} · بدون هاتف: ${num(c.excluded?.noPhone || 0)})</div>
                <div class="grid3" style="gap:6px">
                  <div class="small">تحويل: <b>${num(c.roi?.conversionRate || 0)}%</b></div>
                  <div class="small">فواتير: <b>${num(c.roi?.attributedOrders || 0)}</b></div>
                  <div class="small">إيراد منسوب: <b style="color:var(--good)">${num(c.roi?.attributedRevenue || 0)}</b></div>
                </div>
                ${(c.recipients || []).length ? `<details><summary class="small">روابط الإرسال المباشر (${c.recipients.length})</summary><div class="stack" style="gap:4px;margin-top:6px">${c.recipients.slice(0, 15).map((r) => `<div class="row small"><span>${esc(r.name)}</span><span class="spacer"></span>${r.status === 'opted_out' ? '<span class="pill bad">ملغى</span>' : `<a class="btn xs soft" target="_blank" rel="noopener" href="${waLink(r.phone, r.message)}">إرسال واتساب</a>`}</div>`).join('')}</div></details>` : ''}
              </div>
            `).join('') : '<div class="empty small">لم يتم إطلاق أي حملة بعد. اختر قالباً من اليمين للبدء.</div>'}
          </div>
        </div>
      `;
    } else if (activeTab === 'tasks') {
      const taskRes = await api('/api/crm/growth/tasks');
      const tasks = taskRes.tasks || [];
      bodyHtml = `
        <div class="grid2" style="gap:12px;align-items:start">
          <form class="card stack" id="taskForm" style="gap:8px">
            <h2 style="margin:0;font-size:1rem">مهمة متابعة جديدة</h2>
            <label class="field">العنوان<input name="title" required maxlength="140" placeholder="مثال: اتصال بعميل الجملة لمتابعة الطلب"></label>
            <div class="grid2">
              <label class="field">النوع
                <select name="kind">${Object.entries(TASK_LABELS).map(([k2, l]) => `<option value="${k2}">${l}</option>`).join('')}</select>
              </label>
              <label class="field">تاريخ الاستحقاق<input name="dueDate" type="date" value="${esc(overview.asOfDay)}"></label>
            </div>
            <label class="field">ملاحظات<textarea name="note" rows="2" maxlength="300"></textarea></label>
            <button class="btn primary" type="submit">حفظ المهمة</button>
          </form>
          <div class="card stack" style="gap:8px">
            <h2 style="margin:0;font-size:1rem">قائمة المهام (${tasks.length})</h2>
            ${tasks.length ? tasks.map((t) => `
              <div class="row" style="gap:8px;padding:8px;border:1px solid var(--line);border-radius:10px">
                <div class="grow">
                  <div class="row" style="gap:6px"><span class="pill ${t.status === 'done' ? 'good' : 'warn'}">${t.status === 'done' ? 'مكتملة' : TASK_LABELS[t.kind] || t.kind}</span><b style="${t.status === 'done' ? 'text-decoration:line-through;opacity:.7' : ''}">${esc(t.title)}</b></div>
                  <div class="small muted">${esc(t.partyName || 'عام')} · ${esc(t.dueDate)}</div>
                </div>
                <button class="btn xs ${t.status === 'done' ? '' : 'primary'}" type="button" data-toggle-task="${esc(t.id)}" data-next="${t.status === 'done' ? 'open' : 'done'}">${t.status === 'done' ? 'إعادة فتح' : 'تمت'}</button>
              </div>
            `).join('') : '<div class="empty small">لا توجد مهام متابعة بعد.</div>'}
          </div>
        </div>
      `;
    }

    main.innerHTML = `<div class="page stack">${header}${bodyHtml}</div>`;

    $$('[data-gtab]', main).forEach((b) => (b.onclick = () => { activeTab = b.dataset.gtab; P.growth(main); }));
    $$('[data-seg]', main).forEach((b) => (b.onclick = () => { segFilter = b.dataset.seg; P.growth(main); }));
    $$('[data-open-360]', main).forEach((b) => (b.onclick = () => P.customer360(b.getAttribute('data-open-360'), () => P.growth(main))));
    $$('[data-done-task]', main).forEach((b) => (b.onclick = async () => {
      try {
        await api(`/api/crm/growth/tasks/${b.dataset.doneTask}`, { method: 'PUT', body: { status: 'done' } });
        toast('تم إنهاء المهمة ✓');
        P.growth(main);
      } catch (e) { toast(errMsg(e)); }
    }));
    $$('[data-toggle-task]', main).forEach((b) => (b.onclick = async () => {
      try {
        await api(`/api/crm/growth/tasks/${b.dataset.toggleTask}`, { method: 'PUT', body: { status: b.dataset.next } });
        P.growth(main);
      } catch (e) { toast(errMsg(e)); }
    }));

    const sq = $('#segQ', main);
    if (sq) {
      let tm;
      sq.oninput = () => {
        clearTimeout(tm);
        tm = setTimeout(() => { segQuery = sq.value.trim(); P.growth(main); }, 250);
      };
    }

    const cf = $('#campForm', main);
    if (cf) {
      const tplSel = $('#campTpl', cf);
      if (tplSel) {
        tplSel.onchange = () => {
          const hit = (overview.templates || []).find((x) => x.key === tplSel.value);
          if (!hit) return;
          cf.title.value = hit.title;
          cf.segment.value = hit.segment;
          cf.body.value = hit.body;
        };
      }
      cf.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const out = await api('/api/crm/growth/campaigns', {
            method: 'POST',
            body: {
              title: cf.title.value,
              segment: cf.segment.value,
              couponCode: cf.couponCode.value,
              body: cf.body.value,
              templateKey: tplSel?.value || '',
            },
          });
          toast(`تم إنشاء الحملة (${out.campaign.recipients.length} عميل مستحق)`);
          P.growth(main);
        } catch (err) { toast(errMsg(err)); }
      };
    }

    const tf = $('#taskForm', main);
    if (tf) {
      tf.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('/api/crm/growth/tasks', {
            method: 'POST',
            body: { title: tf.title.value, kind: tf.kind.value, dueDate: tf.dueDate.value, note: tf.note.value },
          });
          toast('تمت إضافة المهمة');
          P.growth(main);
        } catch (err) { toast(errMsg(err)); }
      };
    }
  };
})();
