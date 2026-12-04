// Anket yanıtlarını merkezi e-tabloya gönderir.
//
// Her yanıt önce bu cihaza kaydedilir (localStorage), sonra e-tabloya gönderilir.
// İnternet yoksa yanıt sırada bekler; anket, oyun ya da ana sayfa yeniden açıldığında
// (ya da internet geri geldiğinde) kendiliğinden gönderilir. Her yanıtın bir kimliği vardır;
// aynı yanıt iki kez gönderilse bile e-tabloya bir kez yazılır.
//
// Kurulum: anket-sunucu/Code.gs dosyasının başındaki adımlar.
(function () {
  'use strict';

  // Google Apps Script web uygulaması adresi ("https://script.google.com/macros/s/.../exec").
  // Boş bırakılırsa yanıtlar yalnızca bu cihazda kalır.
  const ENDPOINT = 'https://script.google.com/macros/s/AKfycbwTFIqJoHKtdF5H1RIb08a0cZNevvz-f6Egn9WADQ72x_bbd1HeoewHwqyJPYMCvFe9/exec';

  const STORE_KEY = 'surveyResponses';
  const BATCH = 50;          // bir istekte en çok kaç yanıt gönderilir
  const TIMEOUT_MS = 12000;

  function readAll() {
    try {
      const list = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function writeAll(list) {
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
  }

  function newId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12) + '-' + Math.random().toString(36).slice(2, 12);
  }

  // Gönderilmeyi bekleyen yanıtlar. Kimliği olmayan eski kayıtlar gönderilmez.
  const isPending = (r) => !!r && typeof r.id === 'string' && r.sent === false;

  // Yeni yanıtı bu cihaza kaydeder. Kaydedilemezse hata fırlatır.
  function add(answers) {
    const record = { id: newId(), timestamp: new Date().toISOString(), answers: answers, sent: false };
    const list = readAll();
    list.push(record);
    writeAll(list);
    return record;
  }

  function post(records) {
    const controller = window.AbortController ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null;
    // "text/plain": tarayıcı ön denetim (preflight) isteği atmaz; Apps Script bunu kabul eder
    return fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ records: records.map(r => ({ id: r.id, timestamp: r.timestamp, answers: r.answers })) }),
      signal: controller ? controller.signal : undefined
    })
      .then(res => res.json())
      .then(data => {
        if (!data || !data.ok || !Array.isArray(data.saved)) {
          throw new Error((data && data.error) || 'Beklenmeyen yanıt');
        }
        return data.saved;
      })
      .finally(() => { if (timer) clearTimeout(timer); });
  }

  let inFlight = null;

  // Bekleyen yanıtları gönderir. Hata fırlatmaz; sonuç { configured, sent, pending } döner.
  function flush() {
    if (!ENDPOINT) return Promise.resolve({ configured: false, sent: 0, pending: readAll().filter(isPending).length });
    // Bir gönderim sürüyorsa o bitsin, sonra kalanlar için bir kez daha denenir
    if (inFlight) return inFlight.then(() => flushOnce());
    return flushOnce();
  }

  function flushOnce() {
    if (inFlight) return inFlight;
    const pending = readAll().filter(isPending).slice(0, BATCH);
    if (!pending.length) return Promise.resolve({ configured: true, sent: 0, pending: 0 });

    inFlight = post(pending)
      .then(savedIds => {
        const saved = new Set(savedIds);
        // Bu arada yeni yanıt eklenmiş olabilir: listeyi yeniden oku
        const list = readAll();
        list.forEach(r => { if (r && saved.has(r.id)) r.sent = true; });
        writeAll(list);
        return { configured: true, sent: saved.size, pending: list.filter(isPending).length };
      })
      .catch(err => {
        console.warn('Anket yanıtı gönderilemedi, sonra yeniden denenecek:', err && err.message);
        return { configured: true, sent: 0, pending: readAll().filter(isPending).length, error: true };
      })
      .then(result => { inFlight = null; return result; });
    return inFlight;
  }

  function isSent(id) {
    return readAll().some(r => r && r.id === id && r.sent === true);
  }

  window.SurveySync = {
    add,
    flush,
    isSent,
    readAll,
    isConfigured: () => !!ENDPOINT
  };

  // Sayfa açılınca ve internet geri gelince bekleyenleri gönder
  if (ENDPOINT) {
    window.addEventListener('online', () => { flush(); });
    if (document.readyState === 'loading') {
      window.addEventListener('DOMContentLoaded', () => { flush(); });
    } else {
      flush();
    }
  }
})();
