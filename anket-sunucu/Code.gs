/**
 * "Bir Can'ın Gözünden Dünya" - anket yanıtlarını bir Google E-Tablosu'nda toplar.
 *
 * KURULUM (bir kez yapılır, yaklaşık 5 dakika)
 *  1. Kişisel Google hesabınla https://sheets.new adresini aç. Açılan boş e-tabloya bir ad ver
 *     (ör. "Ekolojik Denge Anket Yanıtları").
 *  2. Menüden Uzantılar > Apps Script'i aç. Düzenleyicideki hazır kodu sil, bu dosyanın
 *     tamamını yapıştır ve kaydet (Ctrl+S).
 *  3. Sağ üstten Dağıt > Yeni dağıtım'a bas. Dişli simgesinden "Web uygulaması"nı seç.
 *       Şu kullanıcı olarak yürüt : Ben
 *       Erişimi olanlar           : Herkes
 *     "Dağıt"a bas, istenen izni ver. ("Google bu uygulamayı doğrulamadı" uyarısı çıkarsa
 *     Gelişmiş > ... adresine git (güvenli değil) yolunu izle; uygulama senin kendi kodun.)
 *  4. Verilen "Web uygulaması" adresini kopyala (sonu /exec ile biter) ve oyunun
 *     js/survey-sync.js dosyasındaki ENDPOINT satırına yapıştır.
 *  5. Adresi tarayıcıda açınca {"ok":true,...} yazısı görünüyorsa kurulum tamamdır.
 *
 * Yanıtlar "Yanıtlar" sayfasına satır satır yazılır. İndirmek için e-tabloda
 * Dosya > İndir > Microsoft Excel ya da Virgülle ayrılmış değerler (.csv).
 *
 * Bu kodu sonradan değiştirirsen: Dağıt > Dağıtımları yönet > kalem simgesi > Sürüm: Yeni sürüm.
 * (Yeni dağıtım açarsan adres değişir.)
 */

var SHEET_NAME = 'Yanıtlar';
var MAX_ROWS = 5000;      // bundan sonra yeni yanıt kabul edilmez (yanlışlıkla dolmasın diye)
var MAX_BATCH = 50;       // bir istekte en çok kaç yanıt
var MAX_TEXT = 2000;      // açık uçlu yanıtın en fazla uzunluğu
var TIME_ZONE = 'Europe/Istanbul';
var QUESTION_COUNT = 12;  // seçmeli soru sayısı; 13. soru açık uçludur

var LABELS = {
  katiliyorum: 'Katılıyorum',
  ksmen: 'Kısmen Katılıyorum',
  katilmiyorum: 'Katılmıyorum'
};

// Oyundan gelen yanıtları kaydeder. Gövde: { records: [ { id, timestamp, answers } ] }
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var data = JSON.parse(e.postData.contents);
    var records = (data && Array.isArray(data.records)) ? data.records.slice(0, MAX_BATCH) : [];
    var sheet = getSheet_();
    var known = knownIds_(sheet);
    var now = Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');

    var saved = [];   // kaydedilen (ya da zaten kayıtlı olan) kimlikler
    var rows = [];
    records.forEach(function (record) {
      var row = toRow_(record, now);
      if (!row) return;
      var id = row[0];
      if (!known[id]) {
        known[id] = true;
        rows.push(row);
      }
      saved.push(id);
    });

    if (rows.length) {
      if (sheet.getLastRow() - 1 + rows.length > MAX_ROWS) {
        return json_({ ok: false, error: 'E-tablo doldu' });
      }
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    }
    return json_({ ok: true, saved: saved });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) { /* kilit alınamadıysa */ }
  }
}

// Adres tarayıcıda açılınca kurulumun çalıştığını gösterir
function doGet() {
  return json_({ ok: true, mesaj: 'Anket toplama adresi çalışıyor.' });
}

// Bir yanıtı e-tablo satırına çevirir; geçersizse null döner
function toRow_(record, now) {
  if (!record || typeof record.id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(record.id)) return null;
  var answers = record.answers || {};
  var row = [record.id, now, deviceTime_(record.timestamp)];
  var answered = 0;
  for (var i = 1; i <= QUESTION_COUNT; i++) {
    var label = LABELS[answers['q' + i]] || '';
    if (label) answered++;
    row.push(label);
  }
  if (!answered) return null;
  row.push(safeText_(answers.q13));
  return row;
}

// Cihazdaki doldurma zamanı (ISO) -> Türkiye saati
function deviceTime_(value) {
  if (typeof value !== 'string' || value.length > 40) return '';
  var date = new Date(value);
  if (isNaN(date.getTime())) return '';
  return Utilities.formatDate(date, TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
}

// Serbest metin: uzunluğu sınırla; "=" gibi işaretlerle başlıyorsa formül sayılmasın
function safeText_(value) {
  var text = String(value == null ? '' : value).slice(0, MAX_TEXT);
  if (/^[=+\-@\t\r\n]/.test(text)) text = "'" + text;
  return text;
}

function getSheet_() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = book.getSheetByName(SHEET_NAME) || book.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    var header = ['Kimlik', 'Kayıt Zamanı', 'Doldurma Zamanı'];
    for (var i = 1; i <= QUESTION_COUNT + 1; i++) header.push('Soru ' + i);
    sheet.getRange(1, 1, 1, header.length).setValues([header]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// E-tabloda zaten bulunan yanıt kimlikleri (aynı yanıt iki kez yazılmasın)
function knownIds_(sheet) {
  var known = {};
  var last = sheet.getLastRow();
  if (last < 2) return known;
  sheet.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { known[String(r[0])] = true; });
  return known;
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
