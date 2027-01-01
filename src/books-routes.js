// HTTP route dispatcher for /api/books/* accounting, parties, expenses, and purchasing endpoints.

const n = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const EPS = 0.009;

export function createBooksRouter(deps) {
  const {
    data, CODES, ensure, acc, partyOf, post,
    createParty, updateParty, partyPayment, partyAdjust,
    newBill, receiveBill, purchaseReturn, addExpense, voidExpense, equity,
    reports, recordAudit, clean, normDigits, save, send, readJson,
  } = deps;

  const range = (url) => {
    const ok = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : '');
    return [ok(url.searchParams.get('from')), ok(url.searchParams.get('to'))];
  };

  return async function handle(req, res, url, p, method, who) {
    if (!who) return send(res, 401, { error: 'Not signed in' });
    const owner = who === 'owner';
    const need = () => send(res, 403, { error: 'للمالك فقط' });
    const by = req.actor || who;
    let m;
    try {
      ensure();
      if (p === '/api/books/parties' && method === 'GET') {
        const list = reports.listParties({ type: url.searchParams.get('type') || '', q: (url.searchParams.get('q') || '').trim(), segment: url.searchParams.get('segment') || '' });
        return send(res, 200, { parties: list.map((x) => (owner ? x : { id: x.id, name: x.name, phone: x.phone, type: x.type, balance: x.balance, points: x.points || 0, creditLimit: x.creditLimit, segments: x.segments, code: x.code, stats: x.stats, openTasks: x.openTasks })) });
      }
      if (p === '/api/books/parties' && method === 'POST') {
        const b = await readJson(req);
        if (!owner && b.type === 'supplier') return need();
        if (!owner) { b.openingBalance = 0; b.creditLimit = 0; }
        const party = createParty(b, by); save(); return send(res, 201, { party });
      }
      if ((m = p.match(/^\/api\/books\/parties\/([\w-]+)$/)) && method === 'GET') { const d = reports.partyDetail(m[1]); if (!d) return send(res, 404, { error: 'غير موجود' }); if (!owner) { d.ledger = []; } return send(res, 200, d); }
      if ((m = p.match(/^\/api\/books\/parties\/([\w-]+)\/interactions$/)) && method === 'POST') { const b = await readJson(req); const it = reports.addInteraction({ ...b, partyId: m[1] }, by); save(); return send(res, 201, { interaction: it }); }
      if ((m = p.match(/^\/api\/books\/interactions\/([\w-]+)\/done$/)) && method === 'POST') { const it = data.interactions.find((x) => x.id === m[1]); if (!it) return send(res, 404, { error: 'غير موجود' }); it.done = true; it.doneAt = new Date().toISOString(); save(); return send(res, 200, { interaction: it }); }
      if (p === '/api/books/tasks' && method === 'GET') return send(res, 200, { tasks: reports.tasks() });

      if (!owner) return need();
      if ((m = p.match(/^\/api\/books\/parties\/([\w-]+)$/)) && method === 'PUT') { const party = updateParty(m[1], await readJson(req), by); save(); return send(res, 200, { party }); }
      if ((m = p.match(/^\/api\/books\/parties\/([\w-]+)$/)) && method === 'DELETE') { const party = partyOf(m[1]); if (!party) return send(res, 404, { error: 'غير موجود' }); if (Math.abs(party.balance) > EPS) return send(res, 400, { error: 'مينفعش تحذف جهة عليها رصيد. سوّي الرصيد الأول.' }); party.active = false; save(); return send(res, 200, { ok: true }); }
      if ((m = p.match(/^\/api\/books\/parties\/([\w-]+)\/payment$/)) && method === 'POST') { const b = await readJson(req); const out = partyPayment({ partyId: m[1], amount: b.amount, method: b.method, note: clean(b.note, 200), ref: clean(b.ref, 60), by, at: b.at ? new Date(b.at).toISOString() : undefined }); save(); return send(res, 201, out); }
      if ((m = p.match(/^\/api\/books\/parties\/([\w-]+)\/adjust$/)) && method === 'POST') { const b = await readJson(req); const out = partyAdjust({ partyId: m[1], delta: b.delta, note: b.note, by, at: b.at ? new Date(b.at).toISOString() : null }); save(); return send(res, 201, out); }

      if (p === '/api/books/dashboard' && method === 'GET') return send(res, 200, reports.dashboard());
      if (p === '/api/books/health' && method === 'GET') return send(res, 200, reports.health());
      if (p === '/api/books/reconcile' && method === 'POST') { const out = reports.reconcile(by); save(); return send(res, 200, { adjustments: out, health: reports.health() }); }
      if (p === '/api/books/accounts' && method === 'GET') return send(res, 200, { accounts: data.accounts.slice().sort((a, b) => a.code.localeCompare(b.code)) });
      if (p === '/api/books/accounts' && method === 'POST') {
        const b = await readJson(req); const code = clean(normDigits(b.code), 10);
        if (!/^\d{4}$/.test(code) || !clean(b.name, 80) || !['asset', 'liability', 'equity', 'revenue', 'expense'].includes(b.type)) return send(res, 400, { error: 'كود (4 أرقام) واسم ونوع صحيح مطلوبين' });
        if (acc(code)) return send(res, 409, { error: 'الكود موجود' });
        const a = { id: 'acc-' + code, code, name: clean(b.name, 80), type: b.type, normalSide: ['asset', 'expense'].includes(b.type) ? 'debit' : 'credit', balance: 0 };
        data.accounts.push(a); save(); return send(res, 201, { account: a });
      }
      if (p === '/api/books/journal' && method === 'GET') {
        const [from, to] = range(url); const q = (url.searchParams.get('q') || '').toLowerCase(); const lim = Math.min(500, Math.max(1, n(url.searchParams.get('limit'), 100)));
        const accMap = new Map(data.accounts.map((a) => [a.code, a.name]));
        const rows = data.journalEntries.filter((j) => reports.inRange(j.date, from, to) && (!q || (j.memo || '').toLowerCase().includes(q) || String(j.no) === q)).slice().sort((a, b) => b.no - a.no).slice(0, lim).map((j) => ({ ...j, lines: j.lines.map((l) => ({ ...l, accountName: accMap.get(l.accountCode) || l.accountCode })) }));
        return send(res, 200, { entries: rows });
      }
      if (p === '/api/books/journal' && method === 'POST') {
        const b = await readJson(req);
        const mlines = (b.lines || []).map((l) => ({ accountCode: String(l.accountCode), debit: normDigits(l.debit), credit: normDigits(l.credit) }));
        if (mlines.some((l) => [CODES.AR, CODES.AP].includes(l.accountCode))) return send(res, 400, { error: 'حسابا العملاء والموردين بيتحركوا من شاشات العملاء والموردين فقط (عشان كشوف الحساب تفضل مظبوطة)' });
        const j = post({ type: 'manual', memo: clean(b.memo, 200) || 'قيد يومية', by, at: b.date ? new Date(b.date).toISOString() : undefined, lines: mlines });
        if (!j) return send(res, 400, { error: 'القيد لازم يكون فيه سطرين على الأقل' });
        recordAudit(data, { action: 'journal.manual', entity: 'journal', entityId: j.id, actor: by, after: { no: j.no, total: j.totalDebit } }); save(); return send(res, 201, { entry: j });
      }
      if ((m = p.match(/^\/api\/books\/ledger\/(\d{4})$/)) && method === 'GET') { const [from, to] = range(url); return send(res, 200, reports.generalLedger(m[1], from, to)); }
      if (p === '/api/books/trial-balance' && method === 'GET') return send(res, 200, reports.trialBalance(range(url)[1]));
      if (p === '/api/books/income' && method === 'GET') { const [from, to] = range(url); return send(res, 200, reports.incomeStatement(from, to)); }
      if (p === '/api/books/balance-sheet' && method === 'GET') return send(res, 200, reports.balanceSheet(range(url)[1]));
      if (p === '/api/books/vat' && method === 'GET') { const [from, to] = range(url); return send(res, 200, reports.vatReport(from, to)); }
      if (p === '/api/books/cashbook' && method === 'GET') { const [from, to] = range(url); return send(res, 200, reports.cashbook(from, to)); }
      if (p === '/api/books/aging' && method === 'GET') return send(res, 200, reports.aging(url.searchParams.get('type') === 'supplier' ? 'supplier' : 'customer'));
      if (p === '/api/books/expenses' && method === 'GET') { const [from, to] = range(url); return send(res, 200, { expenses: data.expenses.filter((e) => reports.inRange(e.at, from, to)).slice(0, 500), categories: data.accounts.filter((a) => a.type === 'expense' && a.code !== CODES.COGS && a.code !== CODES.SHRINK).map((a) => ({ code: a.code, name: a.name })) }); }
      if (p === '/api/books/expenses' && method === 'POST') { const ex = addExpense(await readJson(req), by); save(); return send(res, 201, { expense: ex }); }
      if ((m = p.match(/^\/api\/books\/expenses\/([\w-]+)\/void$/)) && method === 'POST') { const b = await readJson(req).catch(() => ({})); const ex = voidExpense(m[1], by, b?.at ? new Date(b.at).toISOString() : null); save(); return send(res, 200, { expense: ex }); }
      if (p === '/api/books/equity' && method === 'POST') { const j = equity(await readJson(req), by); save(); return send(res, 201, { entry: j }); }

      if (p === '/api/books/purchases' && method === 'GET') {
        const st = url.searchParams.get('status') || ''; const sup = url.searchParams.get('supplierId') || '';
        return send(res, 200, { purchases: data.purchaseBills.filter((b) => (!st || b.status === st) && (!sup || b.supplierId === sup)).slice().reverse().slice(0, 300).map(({ _paidInput, ...x }) => x) });
      }
      if ((m = p.match(/^\/api\/books\/purchases\/([\w-]+)$/)) && method === 'GET') { const b = data.purchaseBills.find((x) => x.id === m[1]); return b ? send(res, 200, { purchase: b }) : send(res, 404, { error: 'غير موجود' }); }
      if (p === '/api/books/purchases' && method === 'POST') {
        const b = await readJson(req);
        const bill = newBill(b, by, b.status === 'ordered' ? 'ordered' : 'received');
        data.purchaseBills.push(bill);
        if (bill.status !== 'ordered') {
          try {
            receiveBill(bill, by, { paid: b.paid, method: b.method, ref: b.ref, at: b.at ? new Date(b.at).toISOString() : null });
          } catch (e) {
            data.purchaseBills.pop();
            throw e;
          }
        }
        save(); return send(res, 201, { purchase: bill });
      }
      if ((m = p.match(/^\/api\/books\/purchases\/([\w-]+)\/receive$/)) && method === 'POST') {
        const bill = data.purchaseBills.find((x) => x.id === m[1]); if (!bill) return send(res, 404, { error: 'غير موجود' });
        const b = await readJson(req);
        receiveBill(bill, by, { paid: b.paid ?? 0, method: b.method, ref: b.ref, at: b.at ? new Date(b.at).toISOString() : null });
        save(); return send(res, 200, { purchase: bill });
      }
      if ((m = p.match(/^\/api\/books\/purchases\/([\w-]+)\/cancel$/)) && method === 'POST') { const bill = data.purchaseBills.find((x) => x.id === m[1]); if (!bill || bill.status !== 'ordered') return send(res, 400, { error: 'يمكن إلغاء أوامر الشراء غير المستلمة فقط' }); bill.status = 'cancelled'; save(); return send(res, 200, { purchase: bill }); }
      if ((m = p.match(/^\/api\/books\/purchases\/([\w-]+)\/return$/)) && method === 'POST') { const bill = purchaseReturn(m[1], await readJson(req), by); save(); return send(res, 200, { purchase: bill }); }
    } catch (e) {
      if (e && e.status) return send(res, e.status, { error: e.message, code: e.code, partyId: e.partyId });
      throw e;
    }
    return send(res, 404, { error: 'Not found' });
  };
}
