// ==UserScript==
// @name         Serum — automatyzacja (zbiorczy)
// @namespace    local.serum-ui
// @version      3.208.0
// @updateURL    https://raw.githubusercontent.com/MikolajQ/userscripty/main/serum-ui.user.js
// @downloadURL  https://raw.githubusercontent.com/MikolajQ/userscripty/main/serum-ui.user.js
// @description  WYNIKI OPERACJI, SMS (kody wysłanych eDokumentów nad „eDok (SMS)”: zielony wysłany / pomarańczowy w kolejce / czerwony błąd, dymek tylko przy wejściu do kolejki i przy błędzie), Podpisz e-receptę, eZLA OSTRZEŻENIE (przerwa między zwolnieniami) auto Wyślij, Powód edycji, „Roboczy” zapisuje bez zamykania wizyty, Podpisz (podpis elektroniczny: PIN + Zapamiętaj), LUX MED, login, auto Wizyty (EDM), klik wiersz→Edytuj, klik wiersz historii pola→Wstaw, klik wiersz zlecenia laboratoryjnego→Edytuj, klik wiersz w LEKI PRZEPISANE→Wybierz (zaznaczony wiersz na zielono), klik wiersz szablonu IPOM→Wstaw, toast, mini paginacja obok Filtruj, Historia wizyt wczytywana w tle + Rozwiń, auto kod ICD-9 wg uwag z terminarza, ACR wyliczany z albuminy i kreatyniny w moczu, gdy laboratorium nie podało go samo, HOMA-IR z glukozy i insuliny na czczo (przycisk „Wklej ostatnie wyniki”, Ctrl+V i środkowy przycisk), auto OK dialogi, IPOM (etykieta w nagłówku wizyty, stratyfikacja „stabilny”, wizyta kontrolna i rozpoznania z wywiadu ogólnego w nowej karcie, badania „Najszybciej jak to możliwe”, wizyty „Po wykonaniu zleconych badań”, przyciski własnych szablonów obok „Szablony”, szablony wizyty B/T/Id/I/M pod „Szablon”, po podpisie DANE WIZYTY), „Zapisz i drukuj” w zleceniu laboratoryjnym (2 strony na poziomej kartce A4), „Porada kompleksowa” przy własnym IPOM-ie z dziś, przekierowanie z błędu 404 i ze strony „Sesja wygasła”, ponowne logowanie po błędzie 404 serwera przy logowaniu (odliczanie, najwyżej 3 próby), sprzątanie przyklejonych nagłówków Serum (płynne przewijanie) (dawniej 3 osobne skrypty — połączone dla wydajności, jeden wspólny obserwator DOM zamiast kilku)
// @match        https://*.serum.com.pl/*
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @grant        unsafeWindow
// @grant        GM_getResourceText
// @resource     pdfjsLib https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js
// @resource     pdfjsWorker https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js
// @run-at       document-start
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  // Czas wstrzyknięcia TEGO uruchomienia skryptu — jeśli po jakimś czasie
  // log debugowania milknie na godziny mimo dalszej pracy, ten znacznik (przez
  // menu „Pokaż log debug”) od razu pokaże, czy to wciąż ten sam, „żywy”
  // egzemplarz skryptu, czy strona się w międzyczasie przeładowała.
  const SCRIPT_BOOT_AT = Date.now();
  const SCRIPT_VERSION = '3.208.0';

  // =====================================================================
  // MODUŁ: „Sesja wygasła - rozpocznij od nowa” (/serum-web/no-session)
  // Serum nie przekierowuje stąd samo — to statyczna strona z linkiem
  // „Kontynuuj” → https://s2.serum.com.pl/ (źródło pobrane 07.12, nagłówek
  // „No-Session: true”, zero skryptów strony). Przechodzimy od razu, na
  // document-start, bez czekania na DOM. Bezpiecznik: najwyżej 3 skoki
  // w 60 s (sessionStorage), żeby ewentualna pętla po stronie serwera
  // nie mieliła karty — wtedy zostaje zwykła strona z przyciskiem.
  // =====================================================================
  (function serumNoSessionModule() {
    if (!location.pathname.startsWith('/serum-web/no-session')) return;
    const KLUCZ = 'serum_ui_no_session_skoki';
    const teraz = Date.now();
    let skoki = [];
    try { skoki = JSON.parse(sessionStorage.getItem(KLUCZ) || '[]').filter(t => teraz - t < 60_000); } catch (_) {}
    if (skoki.length >= 3) return;
    skoki.push(teraz);
    try { sessionStorage.setItem(KLUCZ, JSON.stringify(skoki)); } catch (_) {}
    location.replace(location.origin + '/');
  })();

  // Uruchamia funkcję `fn` w kontekście strony (wstrzyknięty <script>), a nie
  // w kontekście, który Tampermonkey dał skryptowi. Domyślnie (bez @sandbox)
  // TM i w Firefoksie, i w Chromium/Brave i tak wpuszcza skrypt na stronę
  // (tryb „raw”), ale gdyby kiedyś przełączył na piaskownicę, kod strony
  // dalej działałby tak samo. Na document-start kod strony jeszcze nie ruszył.
  // arg (opcjonalny) trafia do fn jako JSON — kod strony nie widzi zmiennych userscriptu.
  function wstrzyknijDoStrony(fn, arg) {
    function inject() {
      const el = document.createElement('script');
      el.textContent = '(' + fn + ')(' + (arg === undefined ? '' : JSON.stringify(arg)) + ');';
      (document.documentElement || document.head || document).appendChild(el);
      el.remove();
    }
    if (document.documentElement) inject();
    else document.addEventListener('DOMContentLoaded', inject, { once: true });
  }

  // =====================================================================
  // MODUŁ: natywne okna alert/confirm strony (dawniej serum-dialogs.user.js)
  // + fałszywe „Dawkomat chwilowo nie odpowiada”
  // Jeden kod, wyłącznie w kontekście strony. Wcześniej reguły były dwa razy
  // (kopia dla piaskownicy i kopia wstrzykiwana) i zdążyły się rozjechać.
  // Łatane jest samo okno: alert/confirm to własne pola window, a
  // Window.prototype.alert nie istnieje ani w Firefoksie, ani w Chromium
  // (sprawdzone), więc łatka prototypu nic nie robiła.
  // Musi wystartować na document-start, zanim strona zdąży wywołać własne
  // alert/confirm — dlatego to pierwsza rzecz w tym pliku.
  //
  // Dawkomat: prescriptions.js (initDawkomat) trzyma JEDEN wspólny timer 15 s
  // (self.dawkomatTimer) dla wszystkich recept. Przy kilku receptach naraz
  // każda nadpisuje uchwyt poprzedniej, a pierwsza wiadomość z dowolnej ramki
  // Dawkomatu kasuje tylko ostatni timer — wcześniejsze odpalają confirm,
  // choć ich Dawkomat dawno się załadował. „OK” przełączałoby wtedy działającą
  // receptę na standardowe dawkowanie.
  // Tu: zapamiętujemy, które ramki Dawkomatu już się odezwały (postMessage).
  // Gdy wszystkie się odezwały — to fałszywy alarm, cicho „Anuluj”.
  // Gdy któraś naprawdę milczy — przeładowujemy ją i dajemy jej jeszcze 20 s;
  // dopiero potem pytamy jak Serum i przy „OK” przełączamy jak initDawkomat.
  // Działa w oknie głównym i w ramkach z tej samej domeny.
  // =====================================================================
  function dialogiStrony() {
    var KEY = '__serumDialogi';
    if (window[KEY]) return;

    function norm(msg) { return msg == null ? '' : String(msg).toLowerCase(); }

    function smsWyslany() {
      try { document.dispatchEvent(new CustomEvent('serum-sms-sent')); } catch (e) {}
    }

    // Powiadomienia bez decyzji do podjęcia — zamykane jak „OK”, czy przyszły
    // jako alert, czy jako confirm.
    function powiadomienie(s) {
      if (s.trim().indexOf('wysłano sms o treści') === 0) {
        smsWyslany();
        return true;
      }
      if (s.indexOf('dokument został podpisany') !== -1) return true;
      // „Wysłano do P1” po podpisaniu IPOM-u.
      if (s.trim().indexOf('wysłano do p1') === 0) {
        ipomPodpisanyZKarty();
        return true;
      }
      if (s.indexOf('dokumenty zostały wysłane do zus') !== -1) return true;
      if (s.indexOf('zapisać świadczenie') !== -1 && s.indexOf('odznaczony') !== -1 && s.indexOf('kontynuować') !== -1) return true;
      return false;
    }

    // Podpis IPOM-u z karty („Zapisz i podpisz”) — ipomjs.js, saveElectronicIPOM:
    //   alert(result.message);
    //   if (result.status == "OK") { uf_schowaj_div(); …trigger("close");
    //     wize_f_zmien_typ_wizyty('ipom', '1473'); … }
    // Odpowiedź OK to {"status":"OK","message":"Wysłano do P1"} (ipom-diag
    // 05.11.2026). To jedno wywołanie, w tym samym zadaniu co alert, kierujemy
    // na DANE WIZYTY — tak jak klik w zakładkę (wize_f_zmien_typ_wizyty('biezaca')).
    // Anulowanie IPOM-u z listy też kończy się „Wysłano do P1”, ale bez
    // otwartej karty — wtedy nic nie zmieniamy.
    function ipomPodpisanyZKarty() {
      var okno = document.getElementById('electronicIPOMPopup');
      if (!document.getElementById('formIPOM') || !okno || !okno.classList.contains('show')) return;
      var oryg = window.wize_f_zmien_typ_wizyty;
      if (typeof oryg !== 'function') return;
      var zglos = function (co) {
        try { document.dispatchEvent(new CustomEvent('serum-ipom-podpisany', { detail: co })); } catch (e) {}
      };
      var zamiast = function (typ) {
        if (window.wize_f_zmien_typ_wizyty === zamiast) window.wize_f_zmien_typ_wizyty = oryg;
        if (typ !== 'ipom') return oryg.apply(this, arguments);
        zglos('DANE WIZYTY zamiast listy IPOM');
        return oryg.call(window, 'biezaca');
      };
      window.wize_f_zmien_typ_wizyty = zamiast;
      setTimeout(function () {
        if (window.wize_f_zmien_typ_wizyty !== zamiast) return;
        window.wize_f_zmien_typ_wizyty = oryg;
        zglos('Serum nie przełączyło zakładki — bez zmian');
      }, 0);
    }

    // Lista ostrzeżeń recepty to linie „ - …” (prescriptions.js,
    // validateCommonFieldsWarn) — po jednej liście na każdą receptę.
    // true tylko, gdy na wszystkich listach jest wyłącznie brak rozpoznania.
    function tylkoBrakRozpoznania(s) {
      var linie = s.split('\n');
      var jest = false;
      for (var i = 0; i < linie.length; i++) {
        var l = linie[i].trim();
        if (l.charAt(0) !== '-') continue;
        if (l !== '- nie wybrano rozpoznania.') return false;
        jest = true;
      }
      return jest;
    }

    function handleAlert(msg) {
      var s = norm(msg);
      if (powiadomienie(s)) return true;
      // „Wróciły wyniki badań laboratoryjnych do zlecenia nr: 0003553105” —
      // powiadomienie (jeden przycisk OK), wyskakujące w trakcie pracy nad
      // inną wizytą. Numer zlecenia jest za każdym razem inny.
      if (s.indexOf('wróciły wyniki badań laboratoryjnych') !== -1) return true;
      // Karta IPOM: wybrany kod ICD10 już jest na liście, Serum i tak go pomija
      // (ipomjs.js, createNewRowIcd10 i createNewRowIcd10WithAlertValidation).
      if (s === 'pominięto powtarzające się kody icd10') return true;
      return false;
    }

    // true/false = odpowiedź za użytkownika, null = pokaż okno.
    function handleConfirm(msg) {
      var s = norm(msg);
      if (s.indexOf('antropometrii') !== -1) {
        if (s.indexOf('zapisać wizytę') !== -1 || s.indexOf('zapisac wizyte') !== -1) return true;
        if (s.indexOf('uzupełnić') !== -1 || s.indexOf('uzupelnic') !== -1) return false;
      }
      if (powiadomienie(s)) return true;
      // „Nie podano kodu procedury ICD-9. Czy kontynuować?” przy zapisie
      // SKIEROWANIA (f_zapisz_skier_spec). Bez sztywnego „icd-9”, żeby
      // zadziałało też przy zapisie „ICD9”.
      if (s.indexOf('nie podano kodu procedury') !== -1 && s.indexOf('kontynuować') !== -1) return true;
      // „Co najmniej jedno z pól jest już uzupełnione. Czy chcesz dopisać
      // wartości z szablonu charakteru wizyty…?”
      if (s.indexOf('szablonu charakteru wizyty') !== -1) return true;
      // „Uwaga! Szablon nadpisze wprowadzone do IPOMu dane.” przy „Wstaw”
      // szablonu na karcie IPOM (ipomjs.js, templateAddIPOM — jedyne miejsce).
      if (s === 'uwaga! szablon nadpisze wprowadzone do ipomu dane.') return true;
      // „ - Nie wybrano rozpoznania. … Czy na pewno zapisać receptę?” przy
      // zapisie/wysyłce recepty (prescriptions.js: validateCommonFieldsWarn,
      // klucz prescriptions.form.validationMessage.noDiagnosis). „OK” tylko,
      // gdy to jedyne ostrzeżenie — brak oddziału NFZ, odpłatności, dawkowania
      // itd. dalej pyta. „…na recepcie refundowanej” to blokujący alert z
      // błędem i zostaje bez zmian.
      if (s.indexOf('czy na pewno zapisać receptę') !== -1 && tylkoBrakRozpoznania(s)) return true;
      return null;
    }

    function dawkomat(win) {
      var doc = win.document;
      var odezwane = new WeakSet();
      var ponowione = new WeakSet();
      win.addEventListener('message', function (e) {
        if (e.source) odezwane.add(e.source);
      }, true);
      function milczy(f) {
        try { return !f.contentWindow || !odezwane.has(f.contentWindow); } catch (e) { return true; }
      }
      function naStandard(f) {
        var row = f.closest('.x-prescriptionDrugRow');
        if (!row) return;
        var $ = win.$Q;
        if ($) {
          $('.x-dawkomatCheck', row).prop('checked', false);
          $('.x-drugDaysPanel, .x-drugDosagePanel', row).show();
          $('.x-drugDosageDawkomatPanel', row).hide();
          $(row).find('.x-drugDosageDawkomat').html('');
          $(row).find('.x-dosageDocumentDescription, .x-dosageDocumentId, .x-dosageDocument').val('');
        }
      }
      var nativeConfirm = win.confirm;
      win.confirm = function (msg) {
        if (norm(msg).indexOf('dawkomat chwilowo nie odpowiada') === -1) {
          return nativeConfirm.apply(this, arguments);
        }
        var ramki = Array.prototype.slice.call(doc.querySelectorAll('iframe.dawkomat-frame')).filter(milczy);
        if (!ramki.length) {
          console.log('[serum-ui] Dawkomat: fałszywy alarm (wszystkie ramki odpowiedziały) — Anuluj');
          return false;
        }
        var nowe = ramki.filter(function (f) { return !ponowione.has(f); });
        if (!nowe.length) return nativeConfirm.apply(this, arguments);
        nowe.forEach(function (f) {
          ponowione.add(f);
          console.log('[serum-ui] Dawkomat: ramka milczy 15 s — przeładowuję');
          f.src = f.src;
        });
        var self = this;
        win.setTimeout(function () {
          var wciaz = nowe.filter(function (f) { return f.isConnected && milczy(f); });
          if (!wciaz.length) return;
          console.log('[serum-ui] Dawkomat: nadal milczy po przeładowaniu');
          if (nativeConfirm.call(self, msg)) wciaz.forEach(naStandard);
        }, 20000);
        return false;
      };
    }

    function patch(win) {
      if (!win || win[KEY]) return;
      win[KEY] = true;
      var nativeAlert = win.alert.bind(win);
      var nativeConfirm = win.confirm.bind(win);
      win.alert = function (msg) {
        if (handleAlert(msg)) return undefined;
        return nativeAlert.apply(this, arguments);
      };
      win.confirm = function (msg) {
        var answer = handleConfirm(msg);
        if (answer !== null) return answer;
        return nativeConfirm.apply(this, arguments);
      };
      // Po naszej łatce, żeby Dawkomat owijał już ją, a nie gołe okno.
      dawkomat(win);
    }

    var widziane = new WeakSet();
    function ramka(f) {
      if (widziane.has(f)) return;
      widziane.add(f);
      try { patch(f.contentWindow); } catch (e) {}
      // Każda nawigacja ramki to nowe okno bez łatki.
      f.addEventListener('load', function () { try { patch(f.contentWindow); } catch (e) {} });
    }
    function skanuj(root) {
      if (root.nodeName === 'IFRAME' || root.nodeName === 'FRAME') ramka(root);
      if (!root.firstElementChild) return;
      var n = root.querySelectorAll('iframe, frame');
      for (var i = 0; i < n.length; i++) ramka(n[i]);
    }

    patch(window);
    skanuj(document);
    // Jeden obserwator ramek dla obu łatek (wcześniej dwa osobne).
    new MutationObserver(function (rs) {
      for (var i = 0; i < rs.length; i++) {
        var a = rs[i].addedNodes;
        for (var j = 0; j < a.length; j++) if (a[j].nodeType === 1) skanuj(a[j]);
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  wstrzyknijDoStrony(dialogiStrony);

  // =====================================================================
  // MODUŁ: przekierowanie z błędu 404 (dawniej serum-redirect-404.user.js)
  // Aktywny tylko na /serum-web/error?code=404 — dla każdej innej strony
  // funkcja zwraca się natychmiast i nic więcej nie robi.
  // =====================================================================
  (function serumRedirect404Module() {
    if (!location.pathname.startsWith('/serum-web/error')) return;

    const params = new URLSearchParams(location.search);
    if (params.get('code') !== '404') return;

    const NOT_FOUND_TEXT = 'poszukiwany zasób nie istnieje';
    const HOME_BUTTON_LABEL = 'strona główna';

    function findHomeButton() {
      for (const el of document.querySelectorAll('button, a, input[type="button"], input[type="submit"]')) {
        const label = (el.textContent || el.value || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (label === HOME_BUTTON_LABEL) return el;
      }
      return null;
    }

    function tryRedirect() {
      const bodyText = (document.body?.textContent || '').toLowerCase();
      if (!bodyText.includes(NOT_FOUND_TEXT)) return false;

      const homeBtn = findHomeButton();
      if (homeBtn) {
        homeBtn.click();
      } else {
        location.replace('https://s2.serum.com.pl/');
      }
      return true;
    }

    function boot404() {
      if (tryRedirect()) return;

      const observer = new MutationObserver(() => {
        if (tryRedirect()) observer.disconnect();
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => observer.disconnect(), 10_000);
    }

    if (document.body) {
      boot404();
    } else {
      document.addEventListener('DOMContentLoaded', boot404, { once: true });
    }
  })();

  // Licznik serii prób auto-logowania — wspólny dla AUTO LOGIN (bootLogin,
  // tam opis bezpiecznika) i modułu błędu 404 po logowaniu niżej.
  const AUTO_LOGIN_PROBY_KEY = 'serum_auto_login_proby_v1';
  const AUTO_LOGIN_MAX_PROB = 3;
  const AUTO_LOGIN_SERIA_OKNO_MS = 5 * 60_000;

  // =====================================================================
  // MODUŁ: „HTTP Status 404 – Not Found” po logowaniu (/dpls/rm/gateway1)
  // 10.12.2026 07:36: POST logowania na /dpls/rm/gateway1 zwrócił gołą
  // stronę Tomcata (tytuł i <h1> „HTTP Status 404 – Not Found”, zero
  // skryptów) — awaria po stronie Serum, raz bez tunelu, raz przez tunel.
  // F5 nie pomaga: wysyła ten sam POST z już zużytym jednorazowym biletem
  // MFA (nagłówek X-MFA-Bilet → p_kodautoryzacyjny, serum-web/mfa/js/mfa.js).
  // Pomogło dopiero świeże logowanie ze strony głównej (07:39).
  // Tu: odliczanie i powrót na „/” przez location.replace (wpis z POST-em
  // znika z historii, więc F5 i „Wstecz” go nie powtórzą) — AUTO LOGIN
  // loguje od nowa. Odstępy rosną (20 s, potem 60 s), żeby nie dobijać
  // przeciążonego serwera. Limit = licznik serii AUTO LOGIN: po
  // AUTO_LOGIN_MAX_PROB próbach zostajemy na stronie z komunikatem
  // i przyciskiem — sami nic więcej nie wysyłamy.
  // Opis przebiegu logowania: serum-struktura struktura/logowanie.md.
  // =====================================================================
  (function serumLogowanie404Module() {
    if (location.pathname !== '/dpls/rm/gateway1') return;

    const BANER_ID = 'serum-ui-login-404';
    const ODSTEP_S = [20, 60];

    function probyWSerii() {
      try {
        const dane = JSON.parse(localStorage.getItem(AUTO_LOGIN_PROBY_KEY) || 'null');
        const n = Number(dane?.n) || 0;
        const od = Date.now() - (Number(dane?.t) || 0);
        return n && od >= 0 && od <= AUTO_LOGIN_SERIA_OKNO_MS ? n : 0;
      } catch (_) { return 0; }
    }

    function przycisk(tekst, akcja) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = tekst;
      Object.assign(b.style, {
        flex: '0 0 auto',
        padding: '5px 12px',
        border: '1px solid rgba(255,255,255,.6)',
        borderRadius: '5px',
        background: 'transparent',
        color: '#fff',
        font: 'inherit',
        cursor: 'pointer',
      });
      b.addEventListener('click', akcja);
      return b;
    }

    function boot() {
      if (!/^HTTP Status 404\b/.test(document.title || '')) return;
      if (document.getElementById(BANER_ID)) return;

      const n = probyWSerii();
      const baner = document.createElement('div');
      baner.id = BANER_ID; // patrz OWN_UI_IDS
      Object.assign(baner.style, {
        position: 'fixed',
        zIndex: '2147483647',
        left: '0',
        right: '0',
        top: '0',
        padding: '10px 16px',
        color: '#fff',
        font: '600 13px/1.45 system-ui, -apple-system, sans-serif',
        boxShadow: '0 2px 10px rgba(0,0,0,.35)',
        display: 'flex',
        alignItems: 'center',
        gap: '14px',
      });
      const tresc = document.createElement('span');
      tresc.style.flex = '1';

      function doLogowania(zrodlo) {
        dbg('logowanie 404: powrót na stronę logowania (' + zrodlo + ')');
        location.replace(location.origin + '/');
      }

      if (n >= AUTO_LOGIN_MAX_PROB) {
        baner.style.background = '#c62828';
        tresc.textContent =
          'Serum ' + n + ' razy z rzędu nie wpuściło po zalogowaniu (błąd 404 po stronie serwera). ' +
          'Auto-logowanie wstrzymane — spróbuj za kilka minut.';
        baner.append(tresc, przycisk('Zaloguj ponownie', () => {
          try { localStorage.removeItem(AUTO_LOGIN_PROBY_KEY); } catch (_) {}
          doLogowania('przycisk po wyczerpaniu prób');
        }));
        document.body.appendChild(baner);
        dbg('logowanie 404: ' + n + ' prób w serii — bez ponawiania');
        return;
      }

      let zostalo = ODSTEP_S[Math.min(Math.max(n - 1, 0), ODSTEP_S.length - 1)];
      const pokaz = () => {
        tresc.textContent =
          'Serum nie wpuściło po zalogowaniu (błąd 404 po stronie serwera, odświeżanie nie pomoże). ' +
          'Ponowne logowanie za ' + zostalo + ' s (próba ' + (n + 1) + ' z ' + AUTO_LOGIN_MAX_PROB + ').';
      };
      const timer = setInterval(() => {
        zostalo -= 1;
        if (zostalo > 0) { pokaz(); return; }
        clearInterval(timer);
        doLogowania('po odliczaniu');
      }, 1000);
      baner.style.background = '#e65100';
      pokaz();
      const anuluj = przycisk('Anuluj', () => {
        clearInterval(timer);
        tresc.textContent = 'Ponowne logowanie anulowane.';
        anuluj.remove();
        dbg('logowanie 404: odliczanie anulowane');
      });
      baner.append(tresc, przycisk('Zaloguj teraz', () => { clearInterval(timer); doLogowania('przycisk'); }), anuluj);
      document.body.appendChild(baner);
      dbg('logowanie 404: ' + n + ' prób w serii — ponowienie za ' + zostalo + ' s');
    }

    // Zawsze odroczone: boot() woła dbg(), a stałe logu są zadeklarowane
    // dalej w pliku — synchroniczne wywołanie w trakcie tego IIFE trafiłoby
    // na TDZ i wywróciło cały skrypt.
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else setTimeout(boot, 0);
  })();

  // =====================================================================
  // Reszta: UI automatyzacja (dawniej serum-ui.user.js), start dopiero
  // gdy <body> jest dostępne — patrz start() na końcu pliku.
  // =====================================================================

  function normalize(text) {
    return (text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function normLabel(text) {
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  // Elementy wstrzykiwane przez TEN skrypt. Mutacje na nich muszą być
  // ignorowane przez wspólny MutationObserver — inaczej skrypt sam siebie
  // napędza w nieskończoność: syncTopPager/modLabKopiujWyniki zapisują styl
  // (pozycję) tych elementów na każdym ticku → zmiana atrybutu „style” →
  // obserwator → scheduleUi → kolejny tick za 400ms → znowu zapis stylu...
  // Dowód z realnych logów: karta robocza tykała co ~0,40s (czyli dokładnie
  // próg debounce'a scheduleUi) NIEPRZERWANIE przez 20+ minut, podczas gdy
  // karta bezczynna — co 3,07s, czyli dokładnie setInterval(uiTick, 3000).
  const OWN_UI_IDS = new Set([
    'serum-ui-toast',
    'serum-ui-top-pager',
    'serum-ui-lab-wklej-btn',
    'serum-ui-clipboard-helper',
    'serum-ui-login-blokada',
    'serum-ui-login-404',
    'serum-ui-ipom-etykieta',
    'serum-ui-ipom-nastepny',
    'serum-ui-sms-kody',
    'serum-ui-talia-szacunek',
    'serum-ui-ipom-szablony',
    'serum-ui-wiz-szablony',
  ]);

  // Mutacje, które NIGDY nie interesują żadnego modułu — czysty szum.
  // Ranking wyzwalaczy z logu 18.08 (710 ticków w 445s):
  //     432 × childList span#czas_sesji_pozostaly_info   ← zegar sesji Serum
  //     176 × attributes tr.tr_over[class]               ← podświetlenie wiersza pod kursorem
  //     134 × attributes input#czas_sesji_pozostaly_data_do[value]
  //     101 × attributes tr.tr_nieparzysty[class]        ← paskowanie tabel
  //      83 × attributes tr.tr_parzysty[class]
  //      ~180 × attributes div.ui-tooltip[style]         ← dymki jQuery UI
  // Czyli ~80% wszystkich ticków brało się z odliczania czasu sesji i
  // kosmetyki tabel. Każdy taki tick to pełny przebieg wszystkich modułów.
  // Realne zmiany (dodanie/usunięcie węzłów) i tak generują własne mutacje,
  // więc odsianie tego szumu niczego nie psuje.
  const SZUM_IDS = new Set(['czas_sesji_pozostaly_info', 'czas_sesji_pozostaly_data_do']);

  function isNoiseMutation(rec) {
    const t = rec.target;
    if (!t) return false;

    // Zmiana tekstu WEWNĄTRZ zegara sesji — celem jest wtedy węzeł tekstowy.
    if (t.nodeType !== Node.ELEMENT_NODE) {
      const rodzic = t.parentElement;
      if (rodzic?.classList?.contains('div_znaki_style')) return true;
      return !!(rodzic?.id && SZUM_IDS.has(rodzic.id));
    }

    if (t.id && SZUM_IDS.has(t.id)) return true;

    // Liczniki znaków pod polami tekstowymi (div.div_znaki_style) przepisują
    // swoją treść przy KAŻDYM naciśnięciu klawisza — w logu z 08.09.2026
    // 68 wyzwolonych ticków z jednego takiego licznika. Żaden nasz moduł nie
    // patrzy na liczbę znaków.
    if (t.classList?.contains('div_znaki_style')) return true;
    if (t.parentElement?.classList?.contains('div_znaki_style')) return true;

    // a.guziczek_bez_marg_szary.zal_sms — Serum przepisuje jego zawartość
    // przez cały dzień: w logach 16–1047 ticków na sesję (28.09: 1047 w 3 h
    // 22 min, drugi wyzwalacz po childList body). Żaden moduł go nie czyta.
    if (rec.type === 'childList' && t.classList?.contains('zal_sms')) return true;

    if (rec.type === 'attributes') {
      // Podświetlenie wiersza pod kursorem i paskowanie tabel.
      if (rec.attributeName === 'class' && t.tagName === 'TR') return true;
      // Klasy komórek: numerowanie wierszy przez Serum (td.s.lp) ORAZ nasze
      // WŁASNE serum-pacjent-hit z markPatientCells — to drugie napędzało
      // kolejne ticki samo z siebie. Nic u nas nie zależy od klasy komórki.
      if (rec.attributeName === 'class' && t.tagName === 'TD') return true;
      // Dymki jQuery UI — pozycjonowane stylem przy każdym najechaniu.
      if (rec.attributeName === 'style' && t.classList?.contains('ui-tooltip')) return true;
      if (rec.attributeName === 'style') {
        // Przyklejony nagłówek tabeli przelicza szerokości kolumn przy każdym
        // przewinięciu (table.przyklej + jej komórki nagłówka), a Serum stale
        // przestyla listy rozwijane. Razem 350+ ticków w jednym logu, wszystkie
        // czysto kosmetyczne. Widoczność elementów i tak sprawdzamy wprost
        // wtedy, gdy nas interesuje — nie przez nasłuchiwanie stylu.
        if (t.tagName === 'TH' || t.tagName === 'SELECT') return true;
        if (t.classList?.contains('przyklej')) return true;
      }
    }
    return false;
  }

  function isOwnUiNode(node) {
    for (let el = node; el; el = el.parentElement) {
      if (el.nodeType === Node.ELEMENT_NODE && el.id && OWN_UI_IDS.has(el.id)) return true;
    }
    return false;
  }

  // Zapis stylu tylko gdy wartość FAKTYCZNIE się zmienia. Przypisanie tej
  // samej wartości i tak przechodzi przez CSSOM i potrafi zgłosić mutację
  // atrybutu (a przy okazji unieważnia style) — a te funkcje wołane są na
  // każdym ticku, więc to czysty, powtarzalny narzut.
  function setStyleIfChanged(el, prop, value) {
    if (el.style[prop] !== value) el.style[prop] = value;
  }

  // Wszystkie elementy o danym id — Serum zostawia w DOM stare kopie okien
  // z tym samym id, a getElementById zwraca tylko pierwszą. Ale getElementById
  // to O(1): null znaczy, że nie ma ANI JEDNEJ kopii, więc pełny przelot
  // dokumentu selektorem [id="…"] (~0,45 ms na tick, log 28.09) robimy tylko
  // wtedy, gdy któraś istnieje.
  function wszystkieZId(id) {
    return document.getElementById(id) ? [...document.querySelectorAll('[id="' + id + '"]')] : [];
  }

  // Log przeżywa przeładowanie strony (sessionStorage). Dotąd był wyłącznie
  // w pamięci, więc każde przeładowanie Serum kasowało historię — a właśnie
  // wtedy log „kończył się wcześniej” i nie było w nim bieżących zdarzeń.
  const DEBUG_LOG_KEY = 'serum_ui_debug_log_v1';
  const DEBUG_LOG = (() => {
    try {
      const zapisany = JSON.parse(sessionStorage.getItem(DEBUG_LOG_KEY) || '[]');
      return Array.isArray(zapisany) ? zapisany : [];
    } catch (_) {
      return [];
    }
  })();

  // Zapis zdławiony do 1×/s — dbg() bywa wołane seriami, a serializacja
  // całego bufora przy każdym wpisie byłaby niepotrzebnym kosztem.
  let debugSaveTimer = null;
  function scheduleDebugSave() {
    if (debugSaveTimer) return;
    debugSaveTimer = setTimeout(() => {
      debugSaveTimer = null;
      zapiszLogTeraz();
    }, 5000);
  }

  function zapiszLogTeraz() {
    try {
      sessionStorage.setItem(DEBUG_LOG_KEY, JSON.stringify(DEBUG_LOG));
    } catch (_) {}
  }

  // sessionStorage.setItem jest SYNCHRONICZNY i blokuje wątek główny, a bufor
  // to nawet 800 wierszy — przy zapisie co sekundę wychodziła z tego stała,
  // powtarzalna zadyszka dokładnie wtedy, gdy dzieje się najwięcej (bo wtedy
  // dbg() leci najgęściej). Co 5 s wystarczy, a przy zamykaniu/ukrywaniu
  // karty dopisujemy resztę, żeby nic z logu nie przepadło.
  window.addEventListener('pagehide', zapiszLogTeraz);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) zapiszLogTeraz();
  });

  function dbg(msg) {
    // Czas LOKALNY (nie UTC) — toISOString() dawał czas UTC, o 2h wcześniejszy
    // od czasu widocznego na zegarze systemowym/zrzutach ekranu latem w PL, co
    // przy porównywaniu logu ze zrzutem ekranu wyglądało jak wielogodzinna
    // cisza/zawieszenie pętli, choć log był w rzeczywistości świeży.
    const d = new Date();
    const t = d.toLocaleTimeString('pl-PL', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
    DEBUG_LOG.push(t + ' ' + msg);
    // Bufor większy niż dawne 300 — log trafia teraz do pliku, więc nie ma
    // powodu go tak mocno przycinać.
    while (DEBUG_LOG.length > 800) DEBUG_LOG.shift();
    scheduleDebugSave();
  }
  // Aktualizowane na samym początku KAŻDEGO uiTick() — niezależnie od tego,
  // czy któryś moduł faktycznie coś zrobił i wywołał dbg(). Bez tego cisza w
  // logu jest niejednoznaczna: nie da się odróżnić „pętla żyje, po prostu nic
  // się nie dzieje” od „pętla w ogóle przestała się uruchamiać” — a to
  // rozróżnienie okazało się kluczowe przy niezamykającym się oknie WYNIKI
  // OPERACJI.
  let uiTickCount = 0;
  let uiLastTickAt = 0;

  // Kto właściwie wywołuje kolejne ticki? Log pokazywał, że karta robocza
  // tyka co ~0,40s (dokładnie próg debounce'a) NIEPRZERWANIE przez wiele
  // minut, choć nikt nic nie klika — czyli coś stale zmienia DOM. Ten licznik
  // pokazuje CO, zamiast zgadywania. Koszt: jeden krótki string na mutację,
  // która i tak przeszła przez filtr i zaplanowała tick (nie na każdą mutację).
  const tickTriggerStats = new Map();
  let szumOdfiltrowany = 0;

  function noteTickTrigger(rec) {
    if (tickTriggerStats.size > 200) return; // twardy limit — nie rośnie w nieskończoność
    const t = rec.target;
    let sig;
    if (t && t.nodeType === Node.ELEMENT_NODE) {
      sig =
        rec.type + ' ' + t.tagName.toLowerCase() +
        (t.id ? '#' + t.id : '') +
        (t.classList?.length ? '.' + [...t.classList].slice(0, 2).join('.') : '') +
        (rec.type === 'attributes' ? '[' + rec.attributeName + ']' : '');
    } else {
      sig = rec.type + ' ' + (t?.nodeName || '?');
    }
    tickTriggerStats.set(sig, (tickTriggerStats.get(sig) || 0) + 1);
  }

  function formatTickTriggers() {
    if (!tickTriggerStats.size) return '(brak zarejestrowanych wyzwalaczy)';
    return [...tickTriggerStats.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([sig, n]) => '  ' + String(n).padStart(6) + ' × ' + sig)
      .join('\n');
  }

  function buildLogText() {
    const now = Date.now();
    const bootAgo = ((now - SCRIPT_BOOT_AT) / 1000).toFixed(0);
    const tickAgo = uiLastTickAt ? ((now - uiLastTickAt) / 1000).toFixed(1) + 's temu' : 'jeszcze ani razu';
    const perTick = uiTickCount ? ((now - SCRIPT_BOOT_AT) / 1000 / uiTickCount).toFixed(2) : '—';
    return (
      'Wersja skryptu: ' + SCRIPT_VERSION + '\n' +
      'Adres strony: ' + location.href + '\n' +
      'Zrzut wykonany: ' + new Date(now).toLocaleString('pl-PL') + '\n' +
      'Skrypt wstrzyknięty: ' + new Date(SCRIPT_BOOT_AT).toLocaleTimeString('pl-PL') + ' (' + bootAgo + 's temu)\n' +
      'Ostatni uiTick(): ' + tickAgo + ' — łącznie ' + uiTickCount + ' ticków (średnio co ' + perTick + 's)\n' +
      'Wpisów w logu: ' + DEBUG_LOG.length + '\n' +
      'Mutacji odfiltrowanych jako szum: ' + szumOdfiltrowany + '\n' +
      'Nagłówki Serum: ' + naglowkiPodsumowanie() + '\n' +
      'Co wyzwalało ticki (najczęstsze):\n' + formatTickTriggers() + '\n' +
      'Czas modułów (od wstrzyknięcia skryptu):\n' + formatModuleProfile() + '\n' +
      'Czas kroków w środku modułów:\n' + formatKrokProfile() + '\n\n' +
      (DEBUG_LOG.join('\n') || '(pusto)')
    );
  }

  // Ten sam tekst dla serum-diag.user.js, który co kwadrans odkłada go do
  // localStorage — log trafia do analizy bez menu Tampermonkeya i kopiowania.
  try {
    if (typeof exportFunction === 'function') exportFunction(buildLogText, unsafeWindow, { defineAs: '__serumUiLog' });
    else unsafeWindow.__serumUiLog = buildLogText;
  } catch (_) {}

  GM_registerMenuCommand?.('Pokaż log debug (Serum)', () => {
    alert(buildLogText());
  });

  // Zapis do pliku — dużo wygodniejszy niż kopiowanie z okienka alert(),
  // a przy dłuższym logu w ogóle jedyny sensowny sposób.
  GM_registerMenuCommand?.('Zapisz log debug do pliku (Serum)', () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const nazwa =
      'serum-log-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
      '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.txt';
    try {
      const blob = new Blob([buildLogText()], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nazwa;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      alert('Nie udało się zapisać logu do pliku: ' + (e?.message || e));
    }
  });

  GM_registerMenuCommand?.('Wyczyść log debug (Serum)', () => {
    DEBUG_LOG.length = 0;
    try { sessionStorage.removeItem(DEBUG_LOG_KEY); } catch (_) {}
    dbg('log wyczyszczony ręcznie');
  });

  // --- WYNIKI OPERACJI ---

  // Okno siedzi zawsze w jednym z dwóch stałych kontenerów Serum, pokazywanych
  // klasą „show”. Logi 08–28.09.2026 (10 plików): 153 z 153 zamknięć poszło
  // pierwszym klikiem w button.popup-close kontenera, nagłówek .popup-header h1
  // to zawsze „Wyniki operacji”. W #ereferralFrame bywa też „Wydruk
  // potwierdzenia wysłania skierowania” — to obsługuje podgląd wydruku.
  // Dawne szukanie nagłówka po tekście i wspinaczka po przodkach aż do <body>
  // (tekst body: 9–10,5 mln znaków) kosztowały 200–630 ms przy KAŻDYM
  // pojawieniu się okna (15–31 „DŁUGI TICK” dziennie).
  const WYNIKI_KONTENERY = ['operationResultsPopup', 'ereferralFrame'];
  const WYNIKI_TYTUL_RE = /wyniki? operacji/i;

  // Przez wspólną listę pokazanych popupów (żywa lista klas) — strona jest
  // w trybie quirks (doctype HTML 4.0 bez adresu), a tam querySelector('#id')
  // nie korzysta z indeksu id i przechodzi cały dokument.
  function findWynikiFrame() {
    for (const frame of pokazanePopupy()) {
      if (!WYNIKI_KONTENERY.includes(frame.id)) continue;
      const h1 = frame.querySelector('.popup-header h1');
      if (h1 && WYNIKI_TYTUL_RE.test(h1.textContent)) return frame;
    }
    return null;
  }

  // „Identyfikator pakietu” jest inny przy każdym wystąpieniu okna recept
  // (potwierdzone logiem). Skierowania go nie mają — tam numer skierowania
  // + początek treści.
  function wynikiSignature(text) {
    const pakiet = text.match(/identyfikator\s*pakietu\D*(\d+)/i);
    if (pakiet) return 'pakiet:' + pakiet[1];
    const referralId = document.querySelector('input.referralId_main')?.value || '';
    return referralId + '|' + normLabel(text).slice(0, 80);
  }

  // Zamknięcie tego okna zwykle uruchamia w Serum odświeżenie leżącej pod spodem
  // listy (np. skierowań). Jeśli klikniemy „Zamknij” zbyt szybko, odświeżenie
  // czasem nie nadąża i lista dubluje wiersz zamiast zaktualizować status —
  // dlatego dajemy chwilę zwłoki zanim faktycznie klikniemy zamknięcie.
  const WYNIKI_CLOSE_DELAY_MS = 500;

  let wynikiHandledSignature = null;
  let wynikiNegatywnaFrame = null;

  function modWynikiOperacji() {
    const frame = findWynikiFrame();
    if (!frame) {
      wynikiHandledSignature = null;
      wynikiNegatywnaFrame = null;
      return;
    }

    const text = frame.textContent || '';
    // Weryfikacja negatywna (także częściowo, przy kilku receptach) zostaje na
    // ekranie do przeczytania — 21 takich okien w logach.
    if (normalize(text).includes('weryfikacja negatywna')) {
      if (wynikiNegatywnaFrame !== frame) dbg('modWynikiOperacji: weryfikacja negatywna — zostawiam okno #' + frame.id);
      wynikiNegatywnaFrame = frame;
      return;
    }

    const signature = wynikiSignature(text);
    if (wynikiHandledSignature === signature) return;
    wynikiHandledSignature = signature;
    dbg('modWynikiOperacji: #' + frame.id + ' — klik krzyżyka za ' + WYNIKI_CLOSE_DELAY_MS + 'ms');

    const ponow = (powod) => {
      dbg('modWynikiOperacji: ' + powod + ' — ponowię');
      if (wynikiHandledSignature === signature) wynikiHandledSignature = null;
      scheduleUi();
    };

    setTimeout(async () => {
      try {
        if (!frame.classList.contains('show')) return; // zamknięte w międzyczasie
        const btn = [...frame.querySelectorAll('button.popup-close')].find((b) => !b.disabled && isOverlayElementVisible(b));
        if (!btn) { ponow('brak widocznego button.popup-close'); return; }
        btn.click();
        await sleepMs(300);
        if (!frame.isConnected || !frame.classList.contains('show') || !isOverlayElementVisible(frame)) {
          dbg('modWynikiOperacji: zamknięto');
          return;
        }
        ponow('klik krzyżyka nie zamknął okna');
      } catch (e) {
        ponow('wyjątek ' + (e?.message || e));
      }
    }, WYNIKI_CLOSE_DELAY_MS);
  }
  // --- WYŚLIJ SMS ---

  let smsClicked = false;

  // Potwierdzone inspektorem:
  //   <span id="wysylkaSmsKodowDostepowychEdokumentow" class="h3_tytul">…</span>
  //   <a id="edokumenty_sms_wyslij" class="a_akc" href="#">Wyślij SMS</a>
  // Dawna bramka po tekście całego <body> (serializacja ~10 mln znaków)
  // i ścieżka awaryjna po tytule okna — usunięte, id wystarczają.
  const SMS_TITLE_ID = 'wysylkaSmsKodowDostepowychEdokumentow';
  const SMS_BUTTON_ID = 'edokumenty_sms_wyslij';

  function modWyslijSms() {
    if (!document.getElementById(SMS_TITLE_ID)) {
      smsClicked = false;
      return;
    }
    if (smsClicked) return;

    const btn = document.getElementById(SMS_BUTTON_ID);
    if (!isOverlayElementVisible(btn)) return;

    smsClicked = true;
    dbg('modWyslijSms: klik Wyślij SMS');
    btn.click();
  }

  // --- eDok (SMS): kody wysłanych SMS-ów nad przyciskiem ---
  // Dane ze zrzutów sms-diag (10.11.2026) i kodu Serum (window.ZaleceniaEDM):
  //  - przycisk: <a class="a_akc zal_kody_edokumenty"> w span#wiz_zalecenia_nowe > span.gr1;
  //    Serum przerysowuje te przyciski (rysuj_przyciski → innerHTML);
  //  - historię SMS-ów okno „Wysyłka SMS kodów dostępowych” bierze z serwera:
  //    uf_promise("ap_wizyty_nowe_ext2.edokumenty_sms_lista",
  //      "p=DEF2]]2[[26]]"+idpacjenta+"[[242]]"+idkontaktu+"[[302]]…"),
  //    idpacjenta = #wiz_e_pacjent_w, idkontaktu = #hid_idkontaktu;
  //  - odpowiedź: table.wiersz_niski, wiersz nagłówka z <th>, potem wiersze
  //    <td>: data wysłania | nr telefonu | treść | status („Wysłany”);
  //  - treść: „Wystawiono dla Ciebie eRecepte. W aptece przygotuj numer PESEL
  //    i podaj kod dostepu: 1234” (kod zmyślony).
  //  - po wysyłce Serum (edokumenty_sms_wyslij_i_odswiez) robi alert(rTxt),
  //    a potem samo pobiera listę i pokazuje okno ponownie (lista_pokaz("T"));
  //  - status: „Do wysłania” (kolejka) → „Wysłany” po kilku s do kilku min.
  // Okno samo wysyła SMS (modWyslijSms), więc historii nie widać przed
  // kliknięciem — pobieramy ją w tle raz na wizytę; po wysyłce czytamy listę
  // z okna Serum, a przy „Do wysłania” pytamy serwer co 3 s do zmiany.
  // Źródłem jest serwer, więc kody widać na każdym komputerze.

  // Kod strony: zapytanie jak w edokumenty_sms_lista_pokaz, bez przesłony.
  // Stała [[302]] jest wpisana przez Serum w kod tej samej klasy.
  function smsStronie() {
    if (window.__serumUiSmsLista) return;
    var param302 = null;
    window.__serumUiSmsLista = function (idpacjenta, idkontaktu, nr) {
      if (typeof window.uf_promise !== 'function') return 'brak uf_promise';
      if (param302 === null) {
        var k = window.ZaleceniaEDM;
        var m = typeof k === 'function' ? /\[\[302\]\](\d+)/.exec(Function.prototype.toString.call(k)) : null;
        if (!m) return 'brak [[302]] w ZaleceniaEDM';
        param302 = m[1];
      }
      var t0 = performance.now();
      var zglos = function (ok, tekst) {
        try {
          document.dispatchEvent(new CustomEvent('serum-sms-lista', {
            detail: nr + '\t' + Math.round(performance.now() - t0) + '\t' + ok + '\t' + tekst,
          }));
        } catch (e) {}
      };
      window.uf_promise('ap_wizyty_nowe_ext2.edokumenty_sms_lista',
        'p=DEF2]]2[[26]]' + idpacjenta + '[[242]]' + idkontaktu + '[[302]]' + param302)
        .then(function (rTxt) { zglos(1, String(rTxt)); }, function (e) { zglos(0, String(e)); });
      return 'OK';
    };
  }

  wstrzyknijDoStrony(smsStronie);

  const SMS_KODY_ID = 'serum-ui-sms-kody';
  // „Do wysłania” → „Wysłany”: Serum wstawia SMS do kolejki, bramka zabiera
  // go po kilku sekundach do kilku minut (obserwacja użytkownika 10.11.2026).
  // Zmiana statusu na serwerze nie rusza DOM-u, więc żaden obserwator jej
  // nie zobaczy — odpytujemy serwer, ale WYŁĄCZNIE gdy jakiś SMS czeka.
  const SMS_CO_MS = 3000;               // odpytywanie przy „Do wysłania” (wymóg: ≤ 3–5 s)
  const SMS_LIMIT_MS = 10 * 60_000;     // dłużej nie czekamy
  const SMS_SWIEZY_MS = 15 * 60_000;    // starsze „Do wysłania” zastane w wizycie — bez śledzenia
  const SMS_OKNO_MS = 5000;             // tyle czekamy po wysyłce na listę w oknie Serum
  const SMS_ZAPYTANIE_MAX_MS = 15_000;  // zapytanie bez odpowiedzi dłużej — uznane za stracone
  // Pełna inwersja u użytkownika — wpisujemy dopełnienia [tło, tekst].
  // Na ekranie: zielony #2e7d32 / pomarańczowy #f9a825 / czerwony #c62828.
  const SMS_KOLOR = {
    ok: ['#d182cd', '#000'],     // „Wysłany”: zielony, biały tekst
    czeka: ['#0657da', '#fff'],  // „Do wysłania”: pomarańczowy, czarny tekst
    blad: ['#39d7d7', '#000'],   // każdy inny status: czerwony, biały tekst
  };
  let smsKlucz = '';        // idpacjenta|idkontaktu bieżącej wizyty
  let smsKody = null;       // [{ kod, n, stan, opis }] bieżącej wizyty albo null = nie wiadomo
  let smsWidziane = null;   // Set id wierszy bieżącej wizyty z ostatniej listy
  let smsPobierz = false;   // pobrać listę przy najbliższym ticku
  let smsRysowane = null;   // smsKody, z których zbudowano obecne kwadraciki
  let smsTabela = null;     // ostatnio odczytana tabela z okna Serum
  let smsPoWysylce = 0;     // Date.now() alertu „Wysłano SMS…”, dopóki nie przyjdzie lista
  let smsAwaryjne = false;  // po wysyłce już pytaliśmy sami (brak listy w oknie)
  let smsNr = 0;            // numer kolejnej listy (zapytania i odczytu z okna)
  const smsZapytania = new Map(); // nr → { klucz, zrodlo, t }
  const smsOstatni = new Map();   // klucz → nr ostatniej przyjętej listy (starsze odpadają)
  const smsSledzone = new Map();  // id wiersza → { klucz, kod, tresc, data, od, n }
  let smsCzujka = null;           // timer odpytywania

  function smsStan(status) {
    return status === 'Wysłany' ? 'ok' : /^do wys/i.test(status) ? 'czeka' : 'blad';
  }

  // 4-cyfrowe liczby po słowie „kod”; SMS bez kodu → „SMS”, żeby nie zginął.
  function smsKodyZ(tresc) {
    const i = tresc.search(/kod/i);
    return (i < 0 ? null : tresc.slice(i).match(/(?<!\d)\d{4}(?!\d)/g)) || ['SMS'];
  }

  function smsGrupuj(wiersze) {
    const m = new Map();
    for (const w of wiersze) {
      const st = smsStan(w.status);
      for (const kod of smsKodyZ(w.tresc)) {
        let g = m.get(kod);
        if (!g) m.set(kod, (g = { kod, n: 0, stan: 'blad', opis: [] }));
        g.n++;
        // Jeden „Wysłany” wystarcza (pacjent ma kod); inaczej czeka > błąd.
        if (st === 'ok' || (st === 'czeka' && g.stan === 'blad')) g.stan = st;
        g.opis.push(w.data + ' · ' + w.status + '\n' + w.tresc);
      }
    }
    return [...m.values()];
  }

  // Wiersze <td>: data | telefon | treść | status (nagłówek z <th> odpada).
  function smsWiersze(korzen) {
    const wiersze = [];
    for (const tr of korzen.getElementsByTagName('tr')) {
      const c = tr.cells;
      if (c.length < 4 || c[0].tagName !== 'TD') continue;
      wiersze.push({ data: c[0].textContent.trim(), tresc: c[2].textContent.trim(), status: c[3].textContent.trim() });
    }
    return wiersze;
  }

  // Tabela historii w oknie „Wysyłka SMS kodów…” (zrzut 10.11):
  // table.pas_naw z #edokumenty_sms_wyslij, zaraz po niej table.wiersz_niski.
  function smsTabelaOkna() {
    const t = document.getElementById(SMS_BUTTON_ID)?.closest('table.pas_naw')?.nextElementSibling;
    return t && t.tagName === 'TABLE' && t.classList.contains('wiersz_niski') ? t : null;
  }

  function smsCzas(ms) {
    const s = Math.round(ms / 1000);
    return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s';
  }

  // Jeden dymek na partię komunikatów; kolor najgorszego (błąd > czeka > ok).
  function smsDymek(kom) {
    if (!kom.length) return;
    const stan = kom.some((k) => k[0] === 'blad') ? 'blad' : kom.some((k) => k[0] === 'czeka') ? 'czeka' : 'ok';
    showToast(kom.map((k) => k[1]).join(' · '), {
      tlo: SMS_KOLOR[stan][0],
      kolor: SMS_KOLOR[stan][1],
      durationMs: stan === 'blad' ? 12_000 : stan === 'ok' ? 8000 : 5000,
    });
  }

  function smsWToku(klucz) {
    const teraz = Date.now();
    let jest = false;
    for (const [nr, z] of smsZapytania) {
      if (teraz - z.t > SMS_ZAPYTANIE_MAX_MS) smsZapytania.delete(nr);
      else if (z.klucz === klucz) jest = true;
    }
    return jest;
  }

  function smsZapytaj(klucz, zrodlo) {
    const [idPac, idKon] = klucz.split('|');
    const nr = ++smsNr;
    smsZapytania.set(nr, { klucz, zrodlo, t: Date.now() });
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    let st;
    try {
      st = typeof uw.__serumUiSmsLista === 'function' ? uw.__serumUiSmsLista(idPac, idKon, nr) : 'brak kodu strony';
    } catch (e) {
      st = 'wyjątek: ' + (e?.message || e);
    }
    if (st === 'OK') return true;
    smsZapytania.delete(nr);
    dbg('modSmsKody: lista niewysłana (' + zrodlo + ') — ' + st);
    return false;
  }

  function smsRozstrzygnij(id, s, w, teraz, kom) {
    smsSledzone.delete(id);
    const ok = smsStan(w.status) === 'ok';
    const czas = smsCzas(teraz - s.od);
    dbg('modSmsKody: ' + s.kod + ' „' + w.status + '” po ' + czas + ' (' + s.n + ' zapytań; data w Serum ' +
      s.data + (w.data !== s.data ? ' → ' + w.data : '') + ')');
    // „Wysłany” widać po zielonej etykiecie — dymek tylko przy błędzie (16.11).
    if (!ok) kom.push(['blad', 'SMS ' + s.kod + ': „' + w.status + '” (po ' + czas + ')']);
  }

  // Lista SMS-ów jednej wizyty — z własnego zapytania albo z okna Serum.
  function smsPrzyjmij(klucz, nr, wiersze, zrodlo, opis) {
    if (nr < (smsOstatni.get(klucz) || 0)) return; // spóźniona starsza odpowiedź
    smsOstatni.set(klucz, nr);
    const teraz = Date.now();
    const biezaca = klucz === smsKlucz;
    const poWysylce = biezaca && smsPoWysylce > 0;
    const kom = [];
    const ids = new Set();
    for (const w of wiersze) {
      const id = klucz + '|' + w.data + '|' + w.tresc;
      ids.add(id);
      const stan = smsStan(w.status);
      const s = smsSledzone.get(id);
      if (s) {
        if (stan !== 'czeka') smsRozstrzygnij(id, s, w, teraz, kom);
        continue;
      }
      // Nowy wiersz po wysyłce: nie było go na poprzedniej liście (albo, gdy
      // poprzedniej nie mamy, ma datę z ostatnich 2 minut).
      const nowy = poWysylce && (smsWidziane ? !smsWidziane.has(id)
        : teraz - new Date(w.data.replace(' ', 'T')).getTime() < 120_000);
      const kod = smsKodyZ(w.tresc).join(', ');
      if (stan !== 'czeka') {
        if (nowy && stan === 'blad') kom.push([stan, 'SMS ' + kod + ': „' + w.status + '”']);
        if (nowy && stan === 'blad') dbg('modSmsKody: ' + kod + ' po wysyłce „' + w.status + '”');
        continue;
      }
      // „Do wysłania”: świeżo wysłany albo zastany, ale młodszy niż kwadrans.
      if (!nowy && !(teraz - new Date(w.data.replace(' ', 'T')).getTime() < SMS_SWIEZY_MS)) continue;
      smsSledzone.set(id, { klucz, kod, tresc: w.tresc, data: w.data, od: nowy ? smsPoWysylce : teraz, n: 0 });
      dbg('modSmsKody: ' + kod + ' „' + w.status + '” — sprawdzam co ' + SMS_CO_MS / 1000 + ' s (data w Serum ' +
        w.data + (nowy ? ', po wysyłce' : ', zastany') + ')');
      if (nowy) kom.push(['czeka', 'SMS ' + kod + ' w kolejce Serum']);
    }
    // Śledzony wiersz zniknął — może Serum przy wysyłce wpisuje nową datę.
    for (const [id, s] of smsSledzone) {
      if (s.klucz !== klucz || ids.has(id)) continue;
      const w = wiersze.find((x) => x.tresc === s.tresc && smsStan(x.status) !== 'czeka');
      if (w) smsRozstrzygnij(id, s, w, teraz, kom);
      else {
        smsSledzone.delete(id);
        dbg('modSmsKody: ' + s.kod + ' — wiersz zniknął z listy (data w Serum ' + s.data + ')');
      }
    }
    smsDymek(kom);
    if (biezaca) {
      const stareKody = smsKody;
      smsKody = smsGrupuj(wiersze);
      smsWidziane = ids;
      if (poWysylce) smsPoWysylce = 0;
      // Odpytywanie co 3 s nie zapycha dziennika: lista tylko przy zmianie.
      const zmiana = !stareKody || stareKody.map((g) => g.kod + g.n + g.stan).join() !== smsKody.map((g) => g.kod + g.n + g.stan).join();
      if (zrodlo !== 'odpytywania' || zmiana) {
        const statusy = new Map();
        for (const w of wiersze) statusy.set(w.status, (statusy.get(w.status) || 0) + 1);
        dbg('modSmsKody: lista z ' + zrodlo + (opis ? ' (' + opis + ')' : '') + ' — ' + wiersze.length + ' SMS' +
          (smsKody.length ? ', kody ' + smsKody.map((g) => g.kod + (g.n > 1 ? '×' + g.n : '')).join(' ') +
            ', statusy ' + [...statusy].map(([s, n]) => s + (n > 1 ? '×' + n : '')).join(', ') : ''));
      }
      if (zmiana) scheduleUi();
    }
    smsCzujkaStart();
  }

  function smsCzujkaStart() {
    if (!smsCzujka && smsSledzone.size) smsCzujka = setTimeout(smsCzujkaTik, SMS_CO_MS);
  }

  function smsCzujkaTik() {
    smsCzujka = null;
    const teraz = Date.now();
    const kom = [];
    const klucze = new Set();
    for (const [id, s] of smsSledzone) {
      if (teraz - s.od > SMS_LIMIT_MS) {
        smsSledzone.delete(id);
        dbg('modSmsKody: ' + s.kod + ' nadal „Do wysłania” po ' + smsCzas(teraz - s.od) + ' (' + s.n + ' zapytań) — koniec sprawdzania');
        // Bez dymka: „Do wysłania” widać po pomarańczowej etykiecie (16.11).
      } else klucze.add(s.klucz);
    }
    smsDymek(kom);
    // Karta w tle: dymka i tak nikt nie zobaczy — zapytanie po powrocie.
    if (!document.hidden) {
      for (const klucz of klucze) {
        if (smsWToku(klucz) || !smsZapytaj(klucz, 'odpytywania')) continue;
        for (const s of smsSledzone.values()) if (s.klucz === klucz) s.n++;
      }
    }
    smsCzujkaStart();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !smsCzujka) return;
    clearTimeout(smsCzujka);
    smsCzujka = null;
    smsCzujkaTik();
  });

  document.addEventListener('serum-sms-lista', (e) => {
    const d = String(e.detail || '');
    const t1 = d.indexOf('\t');
    const t2 = d.indexOf('\t', t1 + 1);
    const t3 = d.indexOf('\t', t2 + 1);
    const nr = Number(d.slice(0, t1));
    const z = smsZapytania.get(nr);
    if (!z) return;
    smsZapytania.delete(nr);
    const ms = d.slice(t1 + 1, t2);
    const tekst = d.slice(t3 + 1);
    if (d.slice(t2 + 1, t3) !== '1') {
      dbg('modSmsKody: lista (' + z.zrodlo + ') — błąd po ' + ms + ' ms: ' + tekst.slice(0, 120));
      return;
    }
    const doc = new DOMParser().parseFromString(tekst, 'text/html');
    smsPrzyjmij(z.klucz, nr, smsWiersze(doc), z.zrodlo, ms + ' ms, ' + tekst.length + ' zn.');
  });

  // Alert „Wysłano SMS o treści…” (dialogiStrony): Serum zaraz samo pobiera
  // listę i pokazuje ją w oknie — czytamy ją stamtąd (modSmsKody). Własne
  // zapytanie tylko, gdy lista w oknie nie pojawi się w SMS_OKNO_MS.
  document.addEventListener('serum-sms-sent', () => {
    if (!smsKlucz) {
      showToast('Wysłano SMS');
      return;
    }
    smsPoWysylce = Date.now();
    smsAwaryjne = false;
    setTimeout(scheduleUi, SMS_OKNO_MS + 100);
  });

  function modSmsKody() {
    const btn = document.getElementById('wiz_zalecenia_nowe')?.querySelector('a.zal_kody_edokumenty') || null;
    const idPac = btn ? document.getElementById('wiz_e_pacjent_w')?.value || '' : '';
    const idKon = idPac ? document.getElementById('hid_idkontaktu')?.value || '' : '';
    const klucz = idKon && idKon !== '0' ? idPac + '|' + idKon : '';
    if (klucz !== smsKlucz) {
      smsKlucz = klucz;
      smsKody = null;
      smsWidziane = null;
      smsPoWysylce = 0;
      smsAwaryjne = false;
      smsPobierz = !!klucz;
    }
    if (klucz) {
      // Okno „Wysyłka SMS kodów…”: Serum wczytuje listę przy otwarciu i po
      // wysyłce (nowa tabela) — odczyt zamiast własnego zapytania.
      // Tylko widoczna tabela — ukryte okno mogło zostać po innej wizycie.
      const tab = smsTabelaOkna();
      if (tab && tab !== smsTabela && isOverlayElementVisible(tab)) {
        smsTabela = tab;
        smsPobierz = false;
        smsPrzyjmij(klucz, ++smsNr, smsWiersze(tab), 'okna Serum', '');
      }
      if (smsPoWysylce && !smsAwaryjne && Date.now() - smsPoWysylce > SMS_OKNO_MS) {
        smsAwaryjne = true;
        smsPobierz = true;
        dbg('modSmsKody: po wysyłce brak listy w oknie Serum przez ' + SMS_OKNO_MS / 1000 + ' s — pytam serwer');
      }
    }
    if (smsPobierz && !smsWToku(klucz)) {
      smsPobierz = false;
      smsZapytaj(klucz, smsAwaryjne ? 'serwera po wysyłce' : 'serwera');
    }

    let el = document.getElementById(SMS_KODY_ID);
    if (!btn || !smsKody?.length) {
      if (el) el.remove();
      smsRysowane = null;
      return;
    }
    if (el && el.nextElementSibling === btn && smsRysowane === smsKody) return;
    el?.remove();
    // Zerowa kotwica tuż przed przyciskiem, kwadraciki wiszą nad nią —
    // nagłówek ZALECENIA nie zmienia układu.
    el = document.createElement('span');
    el.id = SMS_KODY_ID;
    el.style.cssText = 'position:relative;display:inline-block;width:0;height:0;vertical-align:top';
    const rzad = document.createElement('span');
    rzad.style.cssText = 'position:absolute;left:3px;bottom:3px;z-index:5;display:flex;gap:3px;white-space:nowrap';
    for (const g of smsKody) {
      const k = document.createElement('span');
      k.textContent = g.n > 1 ? g.kod + ' ×' + g.n : g.kod;
      k.title = g.opis.join('\n\n');
      const [tlo, tekst] = SMS_KOLOR[g.stan];
      k.style.cssText = 'padding:0 4px;border-radius:3px;font:normal 9pt/1.5 sans-serif;cursor:default;color:' + tekst + ';background:' + tlo;
      rzad.appendChild(k);
    }
    el.appendChild(rzad);
    // Natywny dymek zamiast jQuery UI Serum (jak etykieta IPOM).
    el.addEventListener('mouseover', (e) => e.stopPropagation());
    btn.before(el);
    smsRysowane = smsKody;
  }
  // --- PODPISZ E-RECEPTĘ (PIN wpisany → klik „Podpisz”) ---

  let ereceptSigned = false;

  // getBoundingClientRect i getComputedStyle WYMUSZAJĄ synchroniczne
  // przeliczenie układu strony, jeśli cokolwiek od ostatniego przeliczenia
  // zmieniło DOM. W ciągu jednego ticka pytamy o widoczność tych samych
  // elementów wielokrotnie (kilka modułów), a między pytaniami
  // sami zapisujemy style — czyli klasyczne „zapis, odczyt, zapis, odczyt”,
  // gdzie każdy odczyt płaci za pełny reflow. Pamięć na czas JEDNEGO ticka
  // sprowadza to do jednego przeliczenia.
  // Uwaga: cache działa WYŁĄCZNIE wewnątrz uiTick() (visCache ustawiane tam i
  // od razu kasowane). Kod asynchroniczny — np. odpytywanie „PODGLĄD WYNIKÓW”
  // przy kopiowaniu badań — musi widzieć stan na żywo, więc poza tickiem
  // każde pytanie liczone jest od nowa.
  let visCache = null;

  function isOverlayElementVisible(el) {
    if (!el?.isConnected) return false;
    const zapamietane = visCache?.get(el);
    if (zapamietane !== undefined) return zapamietane;

    const rect = el.getBoundingClientRect();
    // Zerowy prostokąt i tak przesądza sprawę — nie ma po co pytać o styl.
    let widoczny = rect.width > 0 && rect.height > 0;
    if (widoczny) {
      const style = getComputedStyle(el);
      widoczny = style.visibility !== 'hidden' && style.display !== 'none';
    }
    visCache?.set(el, widoczny);
    return widoczny;
  }

  function findEreceptSignButton(pin) {
    let panel = pin.parentElement;
    for (let depth = 0; depth < 12 && panel; depth++) {
      const signBtn = [...panel.querySelectorAll('button.x-buttonSign, button, a, input[type="button"], input[type="submit"]')].find(
        (el) => normLabel(el.textContent || el.value) === 'Podpisz' && isOverlayElementVisible(el)
      );
      if (signBtn) return signBtn;
      panel = panel.parentElement;
    }
    return null;
  }

  // PIN do podpisu e-recepty/IPOM wpisywała dawniej przeglądarka (zapisane
  // hasło), ale Serum zmieniło pole na type="text" + autocomplete="off"
  // (kropki tylko przez CSS -webkit-text-security), więc menedżer haseł go
  // już nie wypełnia. Trzymamy go w pamięci Tampermonkeya, jak PIN do PUE —
  // pytamy raz, przy pierwszej potrzebie; zmiana przez menu.
  // Ten sam PIN podpisuje w Serum wszystko: e-recepty, IPOM i dokumenty CDA.
  const KLUCZ_PODPIS_PIN = 'serum_podpis_pin';
  let podpisPinPytano = false;
  // Ustawiane, gdy podpis CDA z PIN-em wpisanym przez skrypt wróci z odpowiedzią
  // inną niż „OK”. Przy złym PIN-ie każde kolejne okno byłoby kolejną nieudaną
  // próbą — prosta droga do blokady certyfikatu. Jak przy PUE: zdejmuje to
  // zapisanie PIN-u z menu albo przeładowanie strony.
  let cdaAutoPinWstrzymany = false;

  function zapytajOPodpisPin() {
    const wpisany = window.prompt('PIN do podpisów w Serum (e-recepty, IPOM, dokumenty) — zostanie zapamiętany w menedżerze skryptów (Violentmonkey):', '');
    if (wpisany == null) return '';
    const kod = wpisany.trim();
    if (!/^\d{4,}$/.test(kod)) {
      window.alert('PIN musi składać się z cyfr — nie zapisano.');
      return '';
    }
    GM_setValue(KLUCZ_PODPIS_PIN, kod);
    cdaAutoPinWstrzymany = false;
    return kod;
  }

  function podpisPin() {
    const kod = GM_getValue(KLUCZ_PODPIS_PIN, '');
    if (kod) return kod;
    if (podpisPinPytano) return '';
    podpisPinPytano = true;
    return zapytajOPodpisPin();
  }

  GM_registerMenuCommand?.('Ustaw PIN do podpisów (Serum)', () => {
    if (zapytajOPodpisPin()) window.alert('Zapisano PIN do podpisów.');
  });

  // Wpisuje PIN raz na pojawienie się pola (WeakSet) i tylko do pustego —
  // jeśli ktoś go skasuje/poprawi ręcznie, nie nadpisujemy.
  // Zwraca true, gdy PIN został wpisany w tym wywołaniu.
  const wypelnionePolaPin = new WeakSet();
  function wpiszPodpisPin(pin, modul) {
    if (wypelnionePolaPin.has(pin)) return false;
    wypelnionePolaPin.add(pin);
    if (pin.value.trim()) return false;
    const kod = podpisPin();
    if (!kod) {
      dbg(modul + ': brak zapisanego PIN-u do podpisu — wpisz ręcznie lub ustaw w menu');
      return false;
    }
    pin.value = kod;
    pin.dispatchEvent(new Event('input', { bubbles: true }));
    pin.dispatchEvent(new Event('change', { bubbles: true }));
    dbg(modul + ': wpisano zapamiętany PIN');
    return true;
  }

  function modPodpiszERecepte() {
    const pin = document.getElementById('eReceptaPin');
    if (!isOverlayElementVisible(pin)) {
      ereceptSigned = false;
      return;
    }
    if (ereceptSigned) return;
    wpiszPodpisPin(pin, 'modPodpiszERecepte');
    if (!/^\d{4,}$/.test(pin.value.trim())) return;

    const signBtn = findEreceptSignButton(pin);
    if (!signBtn || signBtn.disabled) return;

    ereceptSigned = true;
    dbg('modPodpiszERecepte: klik Podpisz');
    signBtn.click();
  }

  // --- PODPISZ IPOM (okno „IPOM - DOKUMENT”, PIN wpisany → klik „Podpisz”) ---
  // <div id="electronicIPOMPopup" class="popup-window show …"> … PIN: <input>
  // <button class="button x-buttonSign" type="button">Podpisz</button>

  let ipomSigned = false;
  let ipomBrakPinuZalogowany = false;

  function modPodpiszIpom() {
    const popup = document.getElementById('electronicIPOMPopup');
    if (!popup || !popup.classList.contains('show') || !isOverlayElementVisible(popup)) {
      ipomSigned = false;
      ipomBrakPinuZalogowany = false;
      return;
    }
    if (ipomSigned) return;

    const pin = [...popup.querySelectorAll('input[type="password"], input[id*="pin" i], input[name*="pin" i]')]
      .find((el) => isOverlayElementVisible(el));
    if (!pin) {
      if (!ipomBrakPinuZalogowany) dbg('modPodpiszIpom: brak widocznego pola PIN w #electronicIPOMPopup');
      ipomBrakPinuZalogowany = true;
      return;
    }
    wpiszPodpisPin(pin, 'modPodpiszIpom');
    if (!/^\d{4,}$/.test(pin.value.trim())) return;

    const signBtn = [...popup.querySelectorAll('button.x-buttonSign')].find(
      (el) => isOverlayElementVisible(el) && normLabel(el.textContent) === 'Podpisz'
    );
    if (!signBtn || signBtn.disabled) return;

    ipomSigned = true;
    dbg('modPodpiszIpom: klik Podpisz');
    signBtn.click();
  }

  // --- IPOM: etykieta w nagłówku wizyty ---
  // Dane z zrzutu ipom-diag (05.11.2026) i kodu Serum:
  //  - wiersz „Tel.” nagłówka: <td id="wiz_td_telefon"><span id="wiz_e_pacjent_telefon_span">…</span></td>;
  //  - lista IPOM-ów pacjenta (wszystkich lekarzy, wszystkich lat) to
  //    ap_ipom.html_lista: #div_lista_dane > table.wiersz z kolumną „Data utworzenia”
  //    w formacie „dd-mm-rrrr gg:mm”;
  //  - Serum wczytuje ją dopiero po kliknięciu zakładki IPOM, więc przy
  //    otwarciu wizyty pobieramy ją sami w tle (ipomStronie, ~5 KB, ~170 ms).
  // O roku decyduje „Data utworzenia” (decyzja użytkownika 05.11.2026).
  // Zielona: ostatni IPOM z wcześniejszego roku kalendarzowego. Czerwona: był już w tym roku.
  // Brak IPOM-ów — brak etykiety.

  // Kod strony: zapytanie Serum (uf_promise, bez przesłony) tak jak w
  // f_ipom_html("WIZ_EDM"). Stała [[302]] jest wpisana przez Serum w kod
  // strony — bierzemy ją z f_wiz_ipom_js, która jest na stronie od początku
  // (to ona dopiero ładuje ap_ipom.js z f_ipom_html).
  function ipomStronie() {
    if (window.__serumUiIpomLista) return;
    var param302 = null;
    window.__serumUiIpomLista = function (idpacjenta, nr) {
      if (typeof window.uf_promise !== 'function') return 'brak uf_promise';
      if (param302 === null) {
        var f = window.f_wiz_ipom_js;
        var m = typeof f === 'function' ? /\[\[302\]\](\d+)/.exec(Function.prototype.toString.call(f)) : null;
        if (!m) return 'brak [[302]] w f_wiz_ipom_js';
        param302 = m[1];
      }
      var t0 = performance.now();
      var zglos = function (ok, tekst) {
        try {
          document.dispatchEvent(new CustomEvent('serum-ipom-lista', {
            detail: nr + '\t' + Math.round(performance.now() - t0) + '\t' + ok + '\t' + tekst,
          }));
        } catch (e) {}
      };
      window.uf_promise('ap_ipom.html_lista', 'p=DEF2]]2[[26]]' + idpacjenta + '[[302]]' + param302 + '[[466]]WIZ_EDM[[2000]]')
        .then(function (rTxt) { zglos(1, String(rTxt)); }, function (e) { zglos(0, String(e)); });
      return 'OK';
    };
  }

  wstrzyknijDoStrony(ipomStronie);

  const IPOM_ETYKIETA_ID = 'serum-ui-ipom-etykieta';
  const IPOM_NASTEPNY_ID = 'serum-ui-ipom-nastepny';
  const ipomStyl = document.createElement('style');
  ipomStyl.textContent = '@keyframes serum-ui-ipom-miganie{0%,100%{opacity:1}50%{opacity:.15}}';
  document.documentElement.appendChild(ipomStyl);
  let ipomKlucz = '';          // idpacjenta|idkontaktu wizyty, której dotyczy ipomWynik
  let ipomWynik = null;        // { ile, wRoku, rok, ostatni } albo null = nie wiadomo
  let ipomZapytanie = 0;       // numer ostatniego zapytania w tle; starsze odpowiedzi odpadają
  let ipomTryb = '';           // ostatnio narysowany rodzaj etykiety (do logu)
  let ipomPobierz = false;     // pobrać listę przy najbliższym ticku
  let ipomTabelaSekcji = null; // ostatnio przeczytana lista z zakładki IPOM
  const ipomZalogowane = new Set();

  function ipomDbgRaz(msg) {
    if (ipomZalogowane.has(msg)) return;
    ipomZalogowane.add(msg);
    dbg(msg);
  }

  // Kolumna szukana po nagłówku, nie po numerze. Wynik albo napis z powodem,
  // gdy tabela wygląda inaczej niż w zrzucie — wtedy bez etykiety.
  function policzIpom(tabela) {
    const naglowek = tabela?.querySelector('tr.tr_naglowek');
    if (!naglowek) return 'brak tr.tr_naglowek';
    let kol = -1;
    for (let i = 0; i < naglowek.cells.length; i++) {
      if (normLabel(naglowek.cells[i].textContent) === 'Data utworzenia') { kol = i; break; }
    }
    if (kol < 0) return 'brak kolumny „Data utworzenia”';
    // „Tworzący” (autor) i „Personel” — dla porady kompleksowej (modIpomPorada).
    // „Data modyfikacji” — tylko do dymku i logu; liczy się wystawienie.
    let kolT = -1, kolP = -1, kolM = -1;
    for (let i = 0; i < naglowek.cells.length; i++) {
      const t = normLabel(naglowek.cells[i].textContent);
      if (t === 'Tworzący') kolT = i;
      else if (t === 'Personel') kolP = i;
      else if (t === 'Data modyfikacji') kolM = i;
    }
    const teraz = new Date();
    const rok = String(teraz.getFullYear());
    const dzis = String(teraz.getDate()).padStart(2, '0') + '-' + String(teraz.getMonth() + 1).padStart(2, '0') + '-' + rok;
    const wynik = { ile: 0, wRoku: 0, rok, ostatni: '', ostRok: 0, zielona: false,
      dzis: [], bezTworzacego: kolT < 0,
      zmiana: '', bezModyfikacji: kolM < 0 };
    let ostatniRmd = '', zmianaRmd = '';
    for (const tr of tabela.rows) {
      if (tr === naglowek) continue;
      const m = /^(\d{2})-(\d{2})-(\d{4})\b/.exec(normLabel(tr.cells[kol]?.textContent));
      if (!m) return 'wiersz bez daty utworzenia (komórek: ' + tr.cells.length + ', „' + normLabel(tr.textContent).slice(0, 40) + '”)';
      wynik.ile++;
      if (m[0] === dzis) {
        wynik.dzis.push({
          tworzacy: kolT < 0 ? '' : normLabel(tr.cells[kolT]?.textContent),
          personel: kolP < 0 ? '' : normLabel(tr.cells[kolP]?.textContent),
        });
      }
      if (m[3] === rok) wynik.wRoku++;
      const rmd = m[3] + m[2] + m[1];
      if (rmd > ostatniRmd) {
        ostatniRmd = rmd; wynik.ostatni = m[1] + '-' + m[2] + '-' + m[3];
        wynik.ostRok = +m[3];
      }
      // Ostatnia zmiana: najpóźniejsza z dat utworzenia i modyfikacji
      // wszystkich IPOM-ów (pusta modyfikacja = tylko utworzenie).
      const mm = kolM < 0 ? null : /^(\d{2})-(\d{2})-(\d{4})\b/.exec(normLabel(tr.cells[kolM]?.textContent));
      for (const d of mm ? [m, mm] : [m]) {
        const r = d[3] + d[2] + d[1];
        if (r > zmianaRmd) {
          zmianaRmd = r; wynik.zmiana = d[1] + '-' + d[2] + '-' + d[3];
        }
      }
    }
    // Zielona (czas na nowy IPOM): ostatnie wystawienie („Data utworzenia”)
    // z wcześniejszego roku kalendarzowego. Kolejny IPOM możliwy od 1 stycznia
    // następnego roku (3.200, prośba 22.12; wcześniej dodatkowo ≥10 mies.).
    if (wynik.ile) {
      wynik.zielona = wynik.ostRok < teraz.getFullYear();
      wynik.nastepny = '01-01-' + (wynik.ostRok + 1);
    }
    return wynik;
  }

  // --- IPOM z dziś → „Porada kompleksowa” w ŚWIADCZENIACH (3.138) ---
  // Prośba użytkownika 09.11: gdy pacjent ma IPOM utworzony DZIŚ, a jego
  // autorem („Tworzący” na liście IPOM) jest osoba prowadząca wizytę
  // („Personel” w nagłówku), produkt jednostkowy = Porada kompleksowa.
  // Dane: produkt-diag 09.11 (~/serum-audyt/produkt-diag.js):
  //   <select id="sel_poz_produkt" onchange="f_poz_ustaw_domkod_swiad();f_wiz_swiad_onchange_prod_jedn();">
  //   opcja: kod="5.01.00.0000197" „(5.01.00.0000197) Porada kompleksowa”, idkodswproc="413"
  // onchange działa lokalnie (bez zapytań): ustawia sw_wiz_kod_swiadczenia
  // (413 = „22 Osoba objęta opieką koordynowaną”) i przez f_poz_odswiez_pola
  // CZYŚCI produkty dodatkowe (#poz_prod_dod_table, g_j_poz_prod_dod). Każdy
  // produkt dodatkowy ma tam span[iddomks] (tak je liczy f_kod_sw_sprawdz_roznice).
  // Dlatego: produkty dodane przez modProceduryDodatkowe dokładamy po zmianie
  // od nowa; gdy są też inne (ręczne) — nie zmieniamy, tylko informujemy.
  // Lista IPOM-ów przychodzi z modIpomEtykieta (w tle przy otwarciu wizyty,
  // ponownie po podpisaniu IPOM-u), więc IPOM wystawiony w tej wizycie też się liczy.
  const IPOM_PORADA_KOD = '5.01.00.0000197';
  const IPOM_PORADA_MAX_PROB = 3;   // Serum przywróciło inny produkt? Nie walczymy w nieskończoność.
  let ipomPoradaKlucz = '';
  let ipomPoradaStan = '';          // '' | 'ręcznie' | 'pominięte'
  let ipomPoradaProby = 0;
  let ipomPoradaAutor = null;       // { wynik, ok, opis } — ocena autora dla ipomWynik
  const ipomPoradaSluchane = new WeakSet();

  // Imię i nazwisko jako zbiór słów (litery, małe), bez numeru PWZ i kolejności.
  function slowaNazwiska(t) {
    return (String(t).toLowerCase().match(/\p{L}+/gu) || []).filter((w) => w.length > 1);
  }

  // Tekst pola „Personel” z nagłówka wizyty: w tym samym wierszu co ukryte
  // wiz_e_personel_w (id osoby, wymagane przez Serum przy zmianie zakładek).
  function personelWizyty() {
    const tr = document.getElementById('wiz_e_personel_w')?.closest('tr');
    if (!tr) return null;
    for (const inp of tr.querySelectorAll('input')) {
      if (inp.type !== 'text' || !inp.value) continue;
      if (isOverlayElementVisible(inp)) return normLabel(inp.value);
    }
    return null;
  }

  function ipomPoradaOcenAutora(w) {
    if (ipomPoradaAutor?.wynik === w) return ipomPoradaAutor;
    let ok = false, opis;
    const personel = personelWizyty();
    if (w.bezTworzacego) opis = 'brak kolumny „Tworzący” na liście IPOM';
    else if (!personel) opis = 'brak pola „Personel” w nagłówku wizyty';
    else {
      const mojeSlowa = new Set(slowaNazwiska(personel));
      const autorzy = w.dzis.map((d) => d.tworzacy);
      ok = autorzy.some((a) => { const sl = slowaNazwiska(a); return sl.length >= 2 && sl.every((x) => mojeSlowa.has(x)); });
      opis = 'Tworzący dziś: ' + autorzy.map((a) => '„' + a + '”').join(', ') + '; Personel wizyty: „' + personel + '”';
    }
    // Personel nieznany jeszcze (nagłówek w trakcie rysowania) — bez zapamiętania.
    const wynik = { wynik: w, ok, opis };
    if (personel || w.bezTworzacego) ipomPoradaAutor = wynik;
    return wynik;
  }

  function modIpomPorada() {
    const w = ipomWynik;
    if (!ipomKlucz || !w) return;
    if (ipomPoradaKlucz !== ipomKlucz) {
      ipomPoradaKlucz = ipomKlucz;
      ipomPoradaStan = '';
      ipomPoradaProby = 0;
    }
    if (ipomPoradaStan || !w.dzis?.length) return;
    const sel = document.getElementById('sel_poz_produkt');
    if (!sel || !isOverlayElementVisible(sel)) return;
    // Ręczna zmiana produktu (zdarzenie od użytkownika) kończy automat w tej wizycie.
    if (!ipomPoradaSluchane.has(sel)) {
      ipomPoradaSluchane.add(sel);
      const klucz = ipomKlucz;
      sel.addEventListener('change', (e) => {
        if (!e.isTrusted || ipomPoradaKlucz !== klucz || ipomPoradaStan) return;
        ipomPoradaStan = 'ręcznie';
        dbg('modIpomPorada: produkt zmieniony ręcznie na „' + normLabel(sel.options[sel.selectedIndex]?.text) + '” — nie zmieniam w tej wizycie');
      });
    }
    if (sel.options[sel.selectedIndex]?.getAttribute('kod') === IPOM_PORADA_KOD) return;

    const autor = ipomPoradaOcenAutora(w);
    if (!autor.ok) { ipomDbgRaz('modIpomPorada: IPOM z dziś, ale bez zmiany produktu — ' + autor.opis); return; }

    const opcja = [...sel.options].findIndex((o) => o.getAttribute('kod') === IPOM_PORADA_KOD);
    if (opcja < 0) { ipomPoradaStan = 'pominięte'; dbg('modIpomPorada: brak opcji kod=' + IPOM_PORADA_KOD + ' w produktach'); return; }

    // Produkty dodatkowe znikną przy zmianie — dokładamy tylko te, które
    // sami dodaliśmy; przy innych nie ruszamy produktu.
    const tabDod = document.getElementById('poz_prod_dod_table');
    const ileDod = tabDod ? tabDod.querySelectorAll('span[iddomks]').length : 0;
    const nasze = [...procDodDodanePrzezNas].filter(proceduraJuzDodana);
    if (ileDod > nasze.length || (!ileDod && tabDod?.firstElementChild)) {
      ipomPoradaStan = 'pominięte';
      dbg('modIpomPorada: IPOM z dziś, ale są produkty dodatkowe spoza automatu (span[iddomks]: ' + ileDod +
        ', naszych: ' + nasze.length + ') — produkt bez zmian');
      showToast('IPOM z dziś: zmień produkt na „Porada kompleksowa” ręcznie — zmiana usunie dodane produkty dodatkowe', { durationMs: 8000 });
      return;
    }

    if (++ipomPoradaProby > IPOM_PORADA_MAX_PROB) {
      ipomPoradaStan = 'pominięte';
      dbg('modIpomPorada: produkt wraca na „' + normLabel(sel.options[sel.selectedIndex]?.text) + '” po ' + IPOM_PORADA_MAX_PROB + ' próbach — przestaję');
      return;
    }
    const przed = normLabel(sel.options[sel.selectedIndex]?.text);
    sel.selectedIndex = opcja;
    sel.dispatchEvent(new Event('change', { bubbles: true })); // onchange Serum: kod świadczenia + odświeżenie pól
    const kodSw = document.getElementById('sw_wiz_kod_swiadczenia');
    dbg('modIpomPorada: „' + przed + '” → „' + normLabel(sel.options[sel.selectedIndex]?.text) + '” (' + autor.opis +
      '); kod świadczenia: „' + normLabel(kodSw?.options[kodSw.selectedIndex]?.text) + '”' +
      (nasze.length ? '; dokładam ponownie: ' + nasze.join(', ') : ''));
    showToast('IPOM z dziś — produkt: Porada kompleksowa', { anchorRect: sel.getBoundingClientRect(), durationMs: 4000 });
    if (nasze.length) {
      // Zniknęły przez zmianę produktu, nie ręcznie: bez wpisu do „usuniętych”
      // i z nowym sprawdzeniem BADANIA PRZEDMIOTOWEGO (punkt odniesienia skasowany).
      for (const n of nasze) procDodDodanePrzezNas.delete(n);
      const opis = document.getElementById('wizb_opis_w');
      if (opis) { procDodBazowyTekst.delete(opis); zaplanujSprawdzenieProcedur(opis, true); }
    }
  }

  // --- IPOM: sugestia (biała migająca etykieta) ---
  // Dane z zrzutu rozpoznania-diag (06.11.2026). Obie sekcje to
  //   table.form > tr > td.sekcja > input#dm_sekcja_pole_rozpoznania | #dm_sekcja_pole_choroby
  //   table.form > tr > td#dm_sekcja_pole_N > div > table.dane
  // Wiersz nagłówka tr.tr_naglowek; kolumna „Kod” ma INNY numer w każdej sekcji
  // (Dotychczasowe rozpoznania: Data|Charakter wizyty|Kod|Opis, Choroby
  // przewlekłe: Data|Kod|Opis), więc szukamy jej po nagłówku. Komórka kodu to
  // sam kod, np. „E11”, „Z76.0”.
  // Biała etykieta: pacjent bez żadnego IPOM-u i choć jeden kod z listy poniżej.
  // Lista z tabeli „Badania diagnostyczne w budżecie powierzonym” (22.12.2026).
  // Kod musi być na niej DOKŁADNIE: E04 tak, E04.1 i E04.2 nie. Cukrzyca też
  // bez rozszerzeń (E11 tak, E11.9 nie) — decyzja użytkownika 22.12, mimo dopisku
  // o rozszerzeniach z grupy E pod kolumną Diabetologia.
  const IPOM_ICD = new Set([
    // kardiologia
    'I10', 'I11', 'I11.0', 'I11.9', 'I12', 'I12.0', 'I12.9',
    'I13', 'I13.0', 'I13.1', 'I13.2', 'I13.9', 'I15', 'I20.1', 'I20.8', 'I20.9',
    'I25', 'I48', 'I50', 'I50.0', 'I50.1', 'I50.9',
    // pulmonologia
    'J41', 'J42', 'J43', 'J44', 'J45',
    // endokrynologia
    'E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E89.0',
    // diabetologia
    'E10', 'E11', 'E13', 'E14', 'R73', 'R73.0',
    // nefrologia
    'N18',
  ]);
  const IPOM_SEKCJE_ICD = ['dm_sekcja_pole_rozpoznania', 'dm_sekcja_pole_choroby'];
  // tabela → { n, pierwszy, ostatni, kody } — przeliczamy tylko, gdy Serum
  // podmieni tabelę albo jej wiersze (węzły, nie tekst: bez czytania komórek).
  const ipomIcdCache = new WeakMap();

  function ipomKodWskazany(kod) {
    return IPOM_ICD.has(kod);
  }

  // Rozszerzenie spoza listy, którego kod podstawowy na niej jest (E11.9 → „E11”,
  // I20.0 → '' bo I20 nie ma). Takie kody też sugerują IPOM, z prośbą o korektę
  // na kod podstawowy (3.202, prośba 22.12).
  function ipomKodPodstawowy(kod) {
    if (IPOM_ICD.has(kod) || !/^[A-Z]\d\d\.\d/.test(kod)) return '';
    const p = kod.slice(0, 3);
    return IPOM_ICD.has(p) ? p : '';
  }

  function ipomKodyZTabeli(tabela) {
    const wiersze = tabela.rows;
    const n = wiersze.length;
    const pierwszy = wiersze[1] || null;
    const ostatni = wiersze[n - 1] || null;
    const c = ipomIcdCache.get(tabela);
    if (c && c.n === n && c.pierwszy === pierwszy && c.ostatni === ostatni) return c.kody;
    const kody = [];
    const naglowek = tabela.querySelector('tr.tr_naglowek');
    let kol = -1;
    if (naglowek) {
      for (let i = 0; i < naglowek.cells.length; i++) {
        if (normLabel(naglowek.cells[i].textContent) === 'Kod') { kol = i; break; }
      }
    }
    if (kol < 0) {
      ipomDbgRaz('modIpomEtykieta: sugestia — brak kolumny „Kod” w tabeli rozpoznań');
    } else {
      for (let i = 0; i < n; i++) {
        const tr = wiersze[i];
        if (tr === naglowek) continue;
        const kod = (tr.cells[kol]?.textContent || '').trim().toUpperCase();
        if (kod && (ipomKodWskazany(kod) || ipomKodPodstawowy(kod)) && kody.indexOf(kod) < 0) kody.push(kod);
      }
    }
    ipomIcdCache.set(tabela, { n, pierwszy, ostatni, kody });
    return kody;
  }

  // Rozpoznania BIEŻĄCEJ wizyty (zrzut rozpoznanie-wizyty-diag 27.11.2026):
  //   td#td_kontener_rozpoznania_icd10 > … > input#wizb_rozpoznanie_N_t (pole tekstowe)
  //                                        + input#wizb_rozpoznanie_N_w[type=hidden] (sam kod, np. „I10”)
  // N = 1 (główne) … 6 (współistniejące). Serum ustawia ATRYBUT value pola _w
  // przy wyborze z podpowiedzi — główny obserwator (attributeFilter value) budzi tick.
  // Podczas pisania _w chwilowo ma niepełny kod (np. „I1”) — ipomKodWskazany go odrzuci.
  const IPOM_WIZYTA_ICD_MAX = 6;

  // Bieżąca wizyta + obie sekcje historii: kody = wprost z listy, korekta =
  // „E11.9 → E11” (pominięte, gdy kod podstawowy też jest). Oba puste = brak sugestii.
  function ipomKodySugestii() {
    const wszystkie = [];
    for (let i = 1; i <= IPOM_WIZYTA_ICD_MAX; i++) {
      const pole = document.getElementById('wizb_rozpoznanie_' + i + '_w');
      if (!pole) break;
      const kod = pole.value.trim().toUpperCase();
      if (kod && (ipomKodWskazany(kod) || ipomKodPodstawowy(kod)) && wszystkie.indexOf(kod) < 0) wszystkie.push(kod);
    }
    for (const id of IPOM_SEKCJE_ICD) {
      const tabela = document.getElementById(id)?.closest('table.form')?.querySelector('table.dane');
      if (!tabela) continue;
      for (const k of ipomKodyZTabeli(tabela)) if (wszystkie.indexOf(k) < 0) wszystkie.push(k);
    }
    const kody = [], korekta = [];
    for (const k of wszystkie) {
      const p = ipomKodPodstawowy(k);
      if (!p) kody.push(k);
      else if (wszystkie.indexOf(p) < 0) korekta.push(k + ' → ' + p);
    }
    return { kody, korekta };
  }

  function ipomUstaw(w, skad) {
    ipomWynik = w;
    dbg('modIpomEtykieta: ' + skad + ' — IPOM: ' + w.ile + ', z ' + w.rok + ': ' + w.wRoku +
      (w.ile ? ', ostatnio wystawiony ' + w.ostatni + ', zmiana ' + w.zmiana + (w.bezModyfikacji ? ' (BRAK kolumny „Data modyfikacji”)' : '') +
        ' → etykieta ' + (w.zielona ? 'zielona' : 'czerwona') : ' → biała tylko przy kodach ICD (rozpoznania wizyty i historii)') +
      (w.dzis.length ? '; z dziś: ' + w.dzis.length : ''));
    rysujEtykieteIpom();
    // Lista to zdarzenie danych, nie zmiana DOM strony (etykietę obserwator
    // pomija) — tick dla modIpomPorada trzeba zamówić samemu.
    scheduleUi();
  }

  function ipomZmianaOpis(w) {
    return w.zmiana && w.zmiana !== w.ostatni ? ', zmieniony ' + w.zmiana : '';
  }

  function rysujEtykieteIpom() {
    const td = document.getElementById('wiz_td_telefon');
    let el = document.getElementById(IPOM_ETYKIETA_ID);
    const w = ipomWynik;
    // Brak IPOM-ów: etykieta tylko jako sugestia (kody ICD w rozpoznaniach).
    // Zielona też podaje kody w dymku (prośba użytkownika 30.11.2026).
    const { kody, korekta } = td && w && (!w.ile || w.zielona) ? ipomKodySugestii() : { kody: [], korekta: [] };
    const biala = !!w && !w.ile;
    // Czerwona: obok drobnym drukiem data następnego IPOM, bez najeżdżania (prośba 07.12).
    // Biała/zielona bez żadnego kodu wprost z listy: w tym samym miejscu, co poprawić.
    const nastepny = td && w && w.ile && !w.zielona && w.nastepny ? 'następny ' + w.nastepny
      : !kody.length && korekta.length ? 'zmień kod ' + korekta.slice(0, 2).join(', ') + (korekta.length > 2 ? '…' : '') : '';
    let el2 = document.getElementById(IPOM_NASTEPNY_ID);
    if (!nastepny) {
      el2?.remove();
    }
    if (!td || !w || (biala && !kody.length && !korekta.length)) {
      el?.remove();
      ipomTryb = '';
      return;
    }
    if (!el || el.parentElement !== td) {
      el?.remove();
      el = document.createElement('span');
      el.id = IPOM_ETYKIETA_ID;
      el.textContent = 'IPOM';
      el.style.cssText = 'display:inline-block;margin-left:12px;padding:0 7px;border-radius:3px;' +
        'color:#000;font:bold 10pt/1.6 sans-serif;letter-spacing:.5px;vertical-align:1px;cursor:pointer';
      // Klik = wejście w zakładkę IPOM. Powtórny klik w aktywną zakładkę każe
      // Serum przeładować sekcję, więc wtedy nic nie robimy.
      el.addEventListener('click', () => {
        const z = document.getElementById('wize_zakladka_ipom');
        if (z && !/topTabsActive/.test(z.className || '')) z.click();
      });
      // Dymek: natywny Firefoksa (większy, wybór użytkownika), nie jQuery UI
      // Serum. Tooltip jQuery UI jest delegowany (łapie mouseover na przodku),
      // więc zatrzymane tu zdarzenie go nie otwiera, a title zostaje.
      el.addEventListener('mouseover', (e) => e.stopPropagation());
      td.appendChild(el);
    }
    if (nastepny) {
      if (!el2 || el2.previousElementSibling !== el) {
        el2?.remove();
        el2 = document.createElement('span');
        el2.id = IPOM_NASTEPNY_ID;
        el2.style.cssText = 'margin-left:5px;font:7pt/1 sans-serif;white-space:nowrap;vertical-align:1px';
        el.after(el2);
      }
      if (el2.textContent !== nastepny) el2.textContent = nastepny;
    }
    const popraw = korekta.length ? '\nDo IPOM potrzebny kod podstawowy — zmień: ' + korekta.join(', ') : '';
    const tytul = biala
      ? 'Warto rozważyć IPOM: pacjent nie ma jeszcze IPOM, a w rozpoznaniach (wizyta i historia) jest ' +
        (kody.length ? kody.join(', ') : 'kod do korekty') + popraw
      : w.zielona
      ? 'Można wystawić nowy IPOM: nowy rok kalendarzowy (ostatni utworzony ' + w.ostatni + ipomZmianaOpis(w) + ')' +
        (kody.length ? '\nW rozpoznaniach (wizyta i historia): ' + kody.join(', ')
          : '\nW rozpoznaniach (wizyta i historia) brak kodów z listy IPOM') + popraw
      : 'IPOM w ' + w.ostRok + ' już był (ostatni utworzony ' + w.ostatni + ipomZmianaOpis(w) + ')' +
        '\nNastępny IPOM możliwy od ' + w.nastepny;
    // Porównanie z własną kopią, nie z el.title: dymek jQuery UI Serum na czas
    // najechania czyści title (żeby nie było natywnego), a jego wstawienie
    // budzi tick — przywrócenie title dawało drugi, natywny dymek po ~1 s.
    if (el.serumUiTytul !== tytul) {
      el.serumUiTytul = tytul;
      el.title = tytul;
      // Użytkownik pracuje z inwersją kolorów (pełna, invert(100%)), więc
      // wpisujemy dopełnienia: na ekranie wychodzi czerwony #c62828 / zielony #2e7d32.
      // Biała na ekranie = czarne tło i biały tekst w kodzie (inwersja), miganie
      // samym CSS (opacity, bez JS w tickach).
      el.style.background = biala ? '#000' : w.zielona ? '#d182cd' : '#39d7d7';
      el.style.color = biala ? '#fff' : '#000';
      el.style.animation = biala ? 'serum-ui-ipom-miganie 2.6s ease-in-out infinite' : '';
      const opisKodow = (kody.join(', ') || 'bez kodów') + (korekta.length ? '; do korekty: ' + korekta.join(', ') : '');
      const tryb = biala ? 'biała (' + opisKodow + ')'
        : w.zielona ? 'zielona (' + opisKodow + ')' : 'czerwona (następny od ' + w.nastepny + ')';
      if (tryb !== ipomTryb) {
        ipomTryb = tryb;
        dbg('modIpomEtykieta: etykieta ' + tryb);
      }
    }
  }

  document.addEventListener('serum-ipom-lista', (e) => {
    const d = String(e.detail || '');
    const t1 = d.indexOf('\t');
    const t2 = d.indexOf('\t', t1 + 1);
    const t3 = d.indexOf('\t', t2 + 1);
    // Odpowiedź na starsze zapytanie albo w międzyczasie przeczytana lista z zakładki.
    if (Number(d.slice(0, t1)) !== ipomZapytanie) return;
    const ms = d.slice(t1 + 1, t2);
    const tekst = d.slice(t3 + 1);
    if (d.slice(t2 + 1, t3) !== '1') {
      dbg('modIpomEtykieta: lista w tle — błąd po ' + ms + ' ms: ' + tekst.slice(0, 120));
      return;
    }
    const doc = new DOMParser().parseFromString(tekst, 'text/html');
    const w = policzIpom(doc.querySelector('#div_lista_dane table'));
    if (typeof w === 'string') {
      dbg('modIpomEtykieta: lista w tle (' + ms + ' ms, ' + tekst.length + ' zn.) — ' + w + '; bez etykiety');
      return;
    }
    ipomUstaw(w, 'lista w tle (' + ms + ' ms)');
  });

  function modIpomEtykieta() {
    const idPac = document.getElementById('wiz_e_pacjent_w')?.value || '';
    // Bez zakładki IPOM (inna komórka) nie pytamy — Serum też by nie pytało.
    const klucz = idPac && document.getElementById('wiz_td_telefon') && document.getElementById('wize_zakladka_ipom')
      ? idPac + '|' + (document.getElementById('hid_idkontaktu')?.value || '')
      : '';
    if (klucz !== ipomKlucz) {
      ipomKlucz = klucz;
      ipomWynik = null;
      ipomPobierz = !!klucz;
    }
    if (ipomPobierz) {
      ipomPobierz = false;
      const nr = ++ipomZapytanie;
      const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
      let st;
      try {
        st = typeof uw.__serumUiIpomLista === 'function' ? uw.__serumUiIpomLista(idPac, nr) : 'brak kodu strony';
      } catch (e) {
        st = 'wyjątek: ' + (e?.message || e);
      }
      if (st !== 'OK') ipomDbgRaz('modIpomEtykieta: lista w tle niewysłana — ' + st);
    }
    // Lista wczytana przez Serum w widocznej zakładce (wejście w nią, zapis
    // karty) jest świeższa niż nasze zapytanie. Tylko widoczna: ukryta sekcja
    // mogłaby dostać spóźnioną odpowiedź z poprzedniej wizyty.
    const sekcja = document.getElementById('wize_sekcja_ipom');
    if (klucz && sekcja?.firstElementChild && sekcja.style.display !== 'none') {
      const tabela = sekcja.querySelector('#div_lista_dane table');
      if (tabela && tabela !== ipomTabelaSekcji) {
        ipomTabelaSekcji = tabela;
        const w = policzIpom(tabela);
        if (typeof w === 'string') {
          ipomDbgRaz('modIpomEtykieta: lista z zakładki — ' + w);
        } else {
          ipomZapytanie++; // odpowiedź w tle, jeśli jeszcze idzie, jest starsza
          ipomUstaw(w, 'lista z zakładki');
          return;
        }
      }
    }
    rysujEtykieteIpom();
  }

  // Po podpisie z karty Serum nie wczytuje już listy (przekierowanie na
  // DANE WIZYTY w dialogiStrony), więc etykietę odświeża nasze zapytanie.
  document.addEventListener('serum-ipom-podpisany', (e) => {
    dbg('IPOM podpisany z karty: ' + String(e.detail || ''));
    if (ipomKlucz) ipomPobierz = true;
    scheduleUiSoon();
  });

  // --- IPOM: po „Zapisz i podpisz” otwórz Antropometrię, gdy brak dzisiejszych pomiarów ---
  // Po udanym podpisie (Serum jest już na DANYCH WIZYTY) pytamy o tę samą listę,
  // którą rysuje f_ant_rysuj_tabela_pomiary_data („Pomiary wg daty”, kolumna
  // „Data pomiaru” dd-mm-rrrr; struktura/pomiary.md). Nie ma wiersza z dzisiejszą
  // datą → f_otworz_antropometria(), czyli to samo co przycisk a#antropo.
  // Nieznana odpowiedź lub błąd też otwiera okno: zbędne łatwo zamknąć.
  function pomiaryListaStronie() {
    if (window.__serumUiPomiaryLista) return;
    window.__serumUiPomiaryLista = function (idpacjenta) {
      if (typeof window.uf_promise !== 'function') return 'brak uf_promise';
      var zglos = function (ok, tekst) {
        try {
          document.dispatchEvent(new CustomEvent('serum-pomiary-lista', { detail: idpacjenta + '\t' + ok + '\t' + tekst }));
        } catch (e) {}
      };
      window.uf_promise('ap_gabinet_pp_antropometria.pomiary_wg_daty_lista', 'p=DEF2]]2[[26]]' + idpacjenta)
        .then(function (rTxt) { zglos(1, String(rTxt)); }, function (e) { zglos(0, String(e)); });
      return 'OK';
    };
    window.__serumUiOtworzAntropometrie = function () {
      if (typeof window.f_otworz_antropometria !== 'function') return 'brak f_otworz_antropometria';
      Promise.resolve(window.f_otworz_antropometria()).catch(function () {});
      return 'OK';
    };
  }

  wstrzyknijDoStrony(pomiaryListaStronie);

  let antropoCzeka = ''; // id pacjenta, dla którego czekamy na listę pomiarów

  const idPacjentaWizyty = () => document.getElementById('wiz_e_pacjent_w')?.value.trim() || '';

  document.addEventListener('serum-ipom-podpisany', (e) => {
    if (!String(e.detail || '').startsWith('DANE WIZYTY')) return; // Serum nie przełączyło zakładki
    const id = idPacjentaWizyty();
    if (!/^\d+$/.test(id)) { dbg('IPOM → Antropometria: brak id pacjenta'); return; }
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    antropoCzeka = id;
    let wynik;
    try { wynik = uw.__serumUiPomiaryLista(id); } catch (err) { wynik = 'wyjątek: ' + err; }
    if (wynik !== 'OK') { antropoCzeka = ''; dbg('IPOM → Antropometria: ' + wynik); }
  });

  document.addEventListener('serum-pomiary-lista', (e) => {
    const [id, ok, ...reszta] = String(e.detail || '').split('\t');
    if (!antropoCzeka || id !== antropoCzeka) return;
    antropoCzeka = '';
    const d = new Date();
    const dzis = String(d.getDate()).padStart(2, '0') + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + d.getFullYear();
    const dok = new DOMParser().parseFromString('<table>' + reszta.join('\t') + '</table>', 'text/html');
    const saDzis = ok === '1' && [...dok.querySelectorAll('td')].some((td) => td.textContent.trim().split(' ')[0] === dzis);
    if (saDzis) { dbg('IPOM → Antropometria: są pomiary z dziś — nie otwieram'); return; }
    const znana = ok === '1' && [...dok.querySelectorAll('th')].some((th) => th.textContent.trim() === 'Data pomiaru');
    otworzAntropometrie(id, znana ? 'brak pomiarów z dziś' : 'NIEZNANA odpowiedź listy pomiarów', Date.now() + 15000);
  });

  function otworzAntropometrie(id, powod, doKiedy) {
    // Automat produktów dodatkowych zamyka po sobie NAJWYŻSZE okno Serum —
    // otwarta w trakcie Antropometria zniknęłaby zamiast słownika.
    if (procDodBiegnie && Date.now() < doKiedy) { setTimeout(() => otworzAntropometrie(id, powod, doKiedy), 100); return; }
    if (idPacjentaWizyty() !== id) { dbg('IPOM → Antropometria: inny pacjent w wizycie — nie otwieram'); return; }
    const sekcja = document.getElementById('div_ant_sekcja_pomiary');
    if (sekcja && isOverlayElementVisible(sekcja)) { dbg('IPOM → Antropometria: okno już otwarte'); return; }
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    let wynik;
    try { wynik = uw.__serumUiOtworzAntropometrie(); } catch (err) { wynik = 'wyjątek: ' + err; }
    dbg('IPOM → Antropometria: ' + powod + ' — ' + (wynik === 'OK' ? 'otwieram' : wynik));
  }

  // --- IPOM: karta — stratyfikacja „stabilny” i wizyta kontrolna ---
  // Z ipomjs.js i zrzutu karty (05.11.2026):
  //  - <select id="dataBasicIPOMidSatisfaction">: "" / S=stabilny / P / Z / N, bez
  //    słuchaczy zmian; szablony Serum ustawiają go samym selectedIndex;
  //  - „+” (button.x-ipomControlVisit) → createNewRowControlVisit: synchronicznie
  //    klonuje wiersz wzorcowy jako tr.x-ipomControlVisitRow;
  //  - plan: select.x-ipomControlVisitTypeOfTerm, 3 = „Po wykonaniu zleconych
  //    badań”, onchange="showOrhideInputControlVisit(this)" chowa pola liczby/jednostki;
  //  - tryb karty z f_dodaj_ipom: nowa (idIpom "", newIPOM T), edycja (idIpom, N),
  //    kopia (idIpom "", N — Serum wypełnia ją potem asynchronicznie z kopiowanego
  //    IPOM-u, ser.ipom.copyIPOM), podgląd (previewIpom wyłącza selecty).
  const ipomKartyObsluzone = new WeakSet();

  // --- IPOM: termin każdego nowego wiersza badań i wizyt kontrolnych ---
  // Z ipomjs.js i zrzutu karty (05.11.2026):
  //  - badania („Zaplanowane badania diagnostyczne”): każde wybrane badanie —
  //    autocomplete ICD9, okno ICD9, Słownik (checkboxy i autocomplete) —
  //    idzie przez ser.ipom.createNewRowIcd9 (wprost przez self albo przez
  //    globalne createNewRowIcd9 → ser.ipom.createNewRowIcd9); wiersz
  //    tr.x-ipomExaminationOrderRow ma select.x-ipomExaminationOrderTypeOfTerm,
  //    2 = „Najszybciej jak to możliwe”, onchange="showOrhideInputExaminationOrder(this)";
  //  - wizyty kontrolne: „+” → ser.ipom.createNewRowControlVisit, 3 = „Po wykonaniu
  //    zleconych badań”;
  //  - szablon i Kopiuj idą przez create…Template z własnym terminem — bez zmian.
  // Podwójna wizyta kontrolna (3.206): templateControlVisitIPOM (szablon i Kopiuj) wiersze
  // obecne na karcie tylko ukrywa ze stanem D, a zapis szablonu wysyła cały formularz
  // (serialize), więc ukryta automatyczna wizyta może trafić do szablonu obok właściwej.
  // Dlatego zastąpione wiersze, których nie ma jeszcze w bazie, są usuwane z formularza,
  // a identyczne wizyty w danych szablonu/kopii wstawiane raz. Zapisane wiersze zostają (D).
  // ser.ipom to nowa instancja przy każdym wczytaniu karty (ipomjs.js ładowany
  // synchronicznie z HTML-em karty), metody to jej własne pola, a wywołania
  // szukają ich na instancji w chwili kliknięcia — owijamy więc pola instancji.
  function ipomTerminyStronie() {
    if (window.__serumUiIpomTerminy) return;
    var zglos = function (tekst) {
      try { document.dispatchEvent(new CustomEvent('serum-ipom-termin', { detail: tekst })); } catch (e) {}
    };
    var ustaw = function (sel, wartosc, tekst) {
      var opcja = null;
      for (var i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value === wartosc) { opcja = sel.options[i]; break; }
      }
      if (!opcja || opcja.text.replace(/\s+/g, ' ').trim() !== tekst) return 'BRAK opcji ' + wartosc + ' = „' + tekst + '”';
      sel.value = wartosc;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return '„' + tekst + '”';
    };
    var owin = function (ip, metoda, klasa, wartosc, tekst) {
      var oryg = ip[metoda];
      var css = '.' + klasa + 'List tr.' + klasa + 'Row select.' + klasa + 'TypeOfTerm';
      ip[metoda] = function () {
        var form = document.getElementById('formIPOM');
        var przed = form ? form.querySelectorAll(css).length : 0;
        var wynik = oryg.apply(this, arguments);
        try {
          var plany = form ? form.querySelectorAll(css) : [];
          var co = [];
          for (var i = przed; i < plany.length; i++) co.push(ustaw(plany[i], wartosc, tekst));
          zglos(metoda + ': ' + (co.join(', ') || 'brak nowego wiersza'));
        } catch (e) {
          zglos(metoda + ': wyjątek ' + (e && e.message || e));
        }
        return wynik;
      };
    };
    var kluczWizyty = function (w) {
      var t = String(w.typeOfTerm);
      // Liczba i jednostka tylko przy „Za”/„Co”, zadania tylko przy 4 — resztę Serum czyści.
      if (t === '1' || t === '2') return t + '|' + (w.valueUnit == null ? '' : w.valueUnit) + '|' + (w.timeUnit == null ? '' : w.timeUnit);
      return t === '4' ? t + '|' + (w.tasks || '') : t;
    };
    var owinWizytySzablonu = function (ip) {
      var oryg = ip.templateControlVisitIPOM;
      ip.templateControlVisitIPOM = function (wizyty) {
        var form = document.getElementById('formIPOM');
        var niezapisane = [];
        var lista = wizyty;
        var powtorzone = 0;
        try {
          var wiersze = form ? form.querySelectorAll('tr.x-ipomControlVisitRow') : [];
          for (var i = 0; i < wiersze.length; i++) {
            var idIpom = wiersze[i].querySelector('.x-ipomControlVisitIdIpom');
            var idWizyty = wiersze[i].querySelector('.x-ipomControlVisitIdVisit');
            if (idIpom && idWizyty && !idIpom.value && !idWizyty.value) niezapisane.push(wiersze[i]);
          }
          if (wizyty && wizyty.length > 1) {
            var byly = {};
            lista = [];
            for (var j = 0; j < wizyty.length; j++) {
              var k = kluczWizyty(wizyty[j]);
              if (byly[k] === 1) { powtorzone++; continue; }
              byly[k] = 1;
              lista.push(wizyty[j]);
            }
          }
        } catch (e) {
          niezapisane = [];
          lista = wizyty;
          powtorzone = 0;
          zglos('templateControlVisitIPOM: wyjątek ' + (e && e.message || e));
        }
        var wynik = oryg.call(this, lista);
        for (var n = 0; n < niezapisane.length; n++) niezapisane[n].remove();
        if (niezapisane.length) ip.processListPatternAtts('.x-ipomControlVisitList', '.x-ipomControlVisitRow');
        zglos('wizyty kontrolne z szablonu/kopii: ' + (lista ? lista.length : 0) +
          ', pominięte powtórzenia: ' + powtorzone + ', usunięte niezapisane wiersze: ' + niezapisane.length);
        return wynik;
      };
    };
    window.__serumUiIpomTerminy = function () {
      var ip = window.ser && window.ser.ipom;
      if (!ip || typeof ip.createNewRowIcd9 !== 'function' || typeof ip.createNewRowControlVisit !== 'function') {
        return 'brak ser.ipom.createNewRowIcd9/createNewRowControlVisit';
      }
      if (ip.__serumUiTerminy) return 'ser.ipom już owinięty (stara instancja?)';
      ip.__serumUiTerminy = true;
      owin(ip, 'createNewRowIcd9', 'x-ipomExaminationOrder', '2', 'Najszybciej jak to możliwe');
      owin(ip, 'createNewRowControlVisit', 'x-ipomControlVisit', '3', 'Po wykonaniu zleconych badań');
      if (typeof ip.templateControlVisitIPOM === 'function' && typeof ip.processListPatternAtts === 'function') owinWizytySzablonu(ip);
      else zglos('brak ser.ipom.templateControlVisitIPOM/processListPatternAtts — powtórzone wizyty z szablonu bez obsługi');
      return 'OK';
    };
  }

  wstrzyknijDoStrony(ipomTerminyStronie);

  document.addEventListener('serum-ipom-termin', (e) => dbg('modIpomKarta: ' + String(e.detail || '')));

  // --- IPOM: rozpoznania z „Wywiadu ogólnego” od razu w nowej karcie (3.171; przycisk z 3.169 usunięty) ---
  // Dane: ipom-wywiad-diag 02.12.2026 (serum-struktura, struktura/ipom.md) i ipomjs.js 05.11:
  //  - „Wywiad ogólny” = ser.openPopupAjax(ctx + "/ipom/icd10GeneralInterview?institutionId=…",
  //    {patientId}) → ser.ajax.getHtml; odpowiedź to gotowy HTML okna (~5 KB, bez
  //    skryptów, ~1,3 s), każda pozycja = input.x-diagnosisGeneralInterviewCheckbox
  //    [data-code][data-description], nic ukrytego; „Wstaw” Serum woła dla
  //    zaznaczonych ser.ipom.createNewRowIcd10WithAlertValidation(kod, opis, {isAlertDuplicated});
  //  - getHtml (bez 4. argumentu) dokleja div.curtain już w chwili wywołania i jej nie
  //    zdejmuje — robi to callback Serum (ser.curtainOff());
  //  - szablon (templateAddIPOM) i Kopiuj (copyIPOM) wołają self.templateDiagnosisIPOM:
  //    KAŻDY .x-ipomDiagnosisRow → stan D + hide() (zostaje w DOM), potem wiersze szablonu
  //    przez createNewRowIcd10Template (stan I, bez sprawdzania duplikatów);
  //  - duplikat dla createNewRowIcd10WithAlertValidation = kod w KAŻDYM wierszu, także
  //    ukrytym z D — dlatego przywracanie po szablonie idzie przez createNewRowIcd10Template.
  // Tu, raz na nową kartę i kopię (z modIpomKarta; nie edycja, podgląd ani typ ≠ I): to samo
  // żądanie w tle, bez zasłony nad kartą (nasza zdjęta zaraz po wywołaniu, gdy przed nim
  // żadnej nie było), odpowiedź parsowana bezwładnie w <template>, każda pozycja przez
  // createNewRowIcd10WithAlertValidation(…, {isAlertDuplicated: true}) — bez alertu, z
  // pominięciem kodów już obecnych (np. dodanych ręcznie w trakcie). Owinięte pole instancji
  // templateDiagnosisIPOM: kody z wywiadu, które przed szablonem/kopią były na karcie (nie
  // usunięte ręcznie), a po nim ich nie ma, wracają na koniec listy.
  // 3.195: tylko kody ze ścieżek IPOM (IPOM_ICD, to samo dopasowanie co ipomKodWskazany);
  // pozostałe odrzucane — nie trafiają na kartę ani do przywracania po szablonie.
  function ipomWywiadStronie(kodyIpom) {
    if (window.__serumUiIpomWywiad) return;
    var sciezki = {};
    for (var j = 0; j < kodyIpom.length; j++) sciezki[kodyIpom[j]] = 1;
    var wSciezce = function (kod) {
      return sciezki[kod] === 1;
    };
    var zglos = function (tekst) {
      try { document.dispatchEvent(new CustomEvent('serum-ipom-wywiad', { detail: tekst })); } catch (e) {}
    };
    // Kody wierszy rozpoznań karty bez usuniętych (Serum: stan D + hide()).
    var obecne = function (form) {
      var s = {};
      var w = form.getElementsByClassName('x-ipomDiagnosisRow');
      for (var i = 0; i < w.length; i++) {
        var st = w[i].getElementsByClassName('x-ipomDiagnosisState')[0];
        if (st && st.value === 'D') continue;
        var k = w[i].getElementsByClassName('x-ipomDiagnosisCode')[0];
        if (k) s[k.textContent.trim()] = 1;
      }
      return s;
    };
    window.__serumUiIpomWywiad = function (tryb) {
      var ser = window.ser;
      var ip = ser && ser.ipom;
      var form = document.getElementById('formIPOM');
      if (!form || !ip || typeof ip.createNewRowIcd10WithAlertValidation !== 'function' || typeof ip.createNewRowIcd10Template !== 'function' ||
          typeof ip.templateDiagnosisIPOM !== 'function' || !ser.ajax || typeof ser.ajax.getHtml !== 'function') {
        return 'brak ser.ipom.createNewRowIcd10WithAlertValidation/createNewRowIcd10Template/templateDiagnosisIPOM / ser.ajax.getHtml';
      }
      if (ip.__serumUiWywiad) return 'ser.ipom już obsłużony (stara instancja?)';
      var idinst = (document.getElementById('dataBasicIPOMinstitutionId') || {}).value;
      var patientId = (document.getElementById('basicInformationPatientId') || {}).value;
      if (!idinst || !patientId) return 'brak institutionId/patientId karty';
      ip.__serumUiWywiad = true;
      var lista = null; // [{kod, opis}] z odpowiedzi — dopiero po wstawieniu

      var oryg = ip.templateDiagnosisIPOM;
      ip.templateDiagnosisIPOM = function () {
        var przed = lista && form.isConnected ? obecne(form) : null;
        var wynik = oryg.apply(this, arguments);
        if (!przed) return wynik;
        try {
          var po = obecne(form);
          var wrocone = [];
          for (var i = 0; i < lista.length; i++) {
            var p = lista[i];
            if (!przed[p.kod] || po[p.kod]) continue;
            ip.createNewRowIcd10Template(p.kod, p.opis);
            po[p.kod] = 1;
            wrocone.push(p.kod);
          }
          zglos(wrocone.length
            ? 'O|po szablonie/kopii przywrócono ' + wrocone.length + ' z wywiadu ogólnego (' + wrocone.join(', ') + ')'
            : 'I|po szablonie/kopii z wywiadu ogólnego nic do przywrócenia');
        } catch (e) {
          zglos('B|przywracanie po szablonie/kopii — wyjątek ' + (e && e.message || e));
        }
        return wynik;
      };

      var t0 = performance.now();
      var straz = setTimeout(function () {
        straz = 0;
        zglos('B|Serum nie odpowiedziało w 30 s — rozpoznania z wywiadu ogólnego nie wstawione');
      }, 30000);
      var zaslona = document.getElementsByClassName('curtain').length;
      ser.ajax.getHtml(ser.contextPath() + '/ipom/icd10GeneralInterview?institutionId=' + idinst, { patientId: patientId }, function (result) {
        try { ser.curtainOff(); } catch (e) {}
        if (!straz) return; // po 30 s już zgłoszone jako błąd
        clearTimeout(straz);
        var t1 = performance.now();
        var ms = ' (' + tryb + ', odpowiedź ' + Math.round(t1 - t0) + ' ms';
        if (ser.ipom !== ip || !form.isConnected) { zglos('I|karta IPOM zamknięta przed odpowiedzią — nic nie wstawiono' + ms + ')'); return; }
        if (typeof result !== 'string') { zglos('B|nieoczekiwana odpowiedź Serum (' + typeof result + ') — rozpoznania z wywiadu ogólnego nie wstawione' + ms + ')'); return; }
        var t = document.createElement('template');
        t.innerHTML = result;
        var pozycje = t.content.querySelectorAll('input.x-diagnosisGeneralInterviewCheckbox');
        if (!pozycje.length) { zglos('I|wywiad ogólny jest pusty — nic do wstawienia' + ms + ')'); return; }
        var wiersze = form.getElementsByClassName('x-ipomDiagnosisRow');
        var przed = wiersze.length;
        var bezKodu = 0;
        var bezAlertu = { isAlertDuplicated: true };
        var l = [];
        var poza = [];
        for (var i = 0; i < pozycje.length; i++) {
          var kod = (pozycje[i].getAttribute('data-code') || '').trim();
          if (!kod) { bezKodu++; continue; }
          if (!wSciezce(kod.toUpperCase())) { poza.push(kod); continue; }
          var opis = pozycje[i].getAttribute('data-description') || '';
          l.push({ kod: kod, opis: opis });
          ip.createNewRowIcd10WithAlertValidation(kod, opis, bezAlertu);
        }
        lista = l;
        var dodane = wiersze.length - przed;
        var juz = l.length - dodane;
        // Rozszerzenia kodów z listy: podpowiedź korekty (jak ipomKodPodstawowy), bez wstawiania.
        var naKarcie = obecne(form);
        var popraw = [];
        for (var z = 0; z < poza.length; z++) {
          var pk = /^[A-Z]\d\d\.\d/.test(poza[z].toUpperCase()) ? poza[z].slice(0, 3).toUpperCase() : '';
          if (pk && sciezki[pk] === 1 && !naKarcie[pk]) popraw.push(poza[z] + ' → ' + pk);
        }
        var pominiete = (poza.length ? ', pominięto ' + poza.length + ' spoza ścieżek IPOM (' + poza.join(', ') + ')' : '') +
          (popraw.length ? '; do IPOM zmień na kod podstawowy: ' + popraw.join(', ') : '');
        zglos((dodane || poza.length ? 'O|' : 'I|') + (dodane
          ? 'wstawiono ' + dodane + ' z wywiadu ogólnego' + (juz ? ', ' + juz + ' już na karcie' : '')
          : l.length
            ? 'wszystkie ' + l.length + ' ze ścieżek IPOM z wywiadu ogólnego są już na karcie'
            : 'z wywiadu ogólnego nic do wstawienia') +
          pominiete +
          (bezKodu ? ', ' + bezKodu + ' bez kodu' : '') +
          ms + ', wstawianie ' + Math.round(performance.now() - t1) + ' ms)');
      });
      // W tle, więc bez zasłony nad kartą: getHtml dokleił ją synchronicznie (zrzut 02.12:
      // „.curtain 0 ms po wywołaniu: 1”). Cudzej, która była już przed wywołaniem, nie ruszamy.
      if (!zaslona) { try { ser.curtainOff(); } catch (e) {} }
      return 'OK';
    };
  }

  wstrzyknijDoStrony(ipomWywiadStronie, [...IPOM_ICD]); // nie Array.from — Prototype.js Serum go psuje

  // Zgłoszenia z kodu strony: „O|…” wstawiono, „I|…” nic do zrobienia (tylko log), „B|…” błąd.
  document.addEventListener('serum-ipom-wywiad', (e) => {
    const s = String(e.detail || '');
    const rodzaj = s.slice(0, 2);
    const tekst = /^[OIB]\|/.test(rodzaj) ? s.slice(2) : s;
    dbg('modIpomWywiad: ' + tekst);
    if (rodzaj === 'I|') return;
    const kotwica = document.getElementById('formIPOM')?.querySelector('button.x-diagnosisGeneralInterviewButton');
    const krotko = tekst.replace(/ \((nowa|kopia), odpowiedź .*\)$/, '');
    const opcje = { durationMs: rodzaj === 'B|' ? 6000 : 3500 };
    if (kotwica?.isConnected && kotwica.getClientRects().length) opcje.anchorRect = kotwica.getBoundingClientRect();
    showToast(rodzaj === 'B|' ? 'Wywiad ogólny: ' + krotko : krotko.charAt(0).toUpperCase() + krotko.slice(1), opcje);
  });

  // --- SKIEROWANIA: Holter RR 24h / ECHO serca / Próba wysiłkowa jednym kliknięciem (3.170) ---
  // Dane: skierowanie-pracownia-diag 02.12.2026 (serum-struktura, struktura/skierowania.md):
  //  - menu „Dodaj” = div#skie_guziki_dodawanie.a_akc_wiecej_div (position:absolute, z 1000,
  //    onclick="jQ(this).toggle();"), otwierane z a#skie_a_akc_plusik
  //    (href=javascript:uf_pokaz_guziki('skie_guziki_dodawanie','skie_a_akc_plusik','P'));
  //    pozycja = a.a_akc.a_akc_wiecej[onclick="f_dodaj_skier('','1')"] (display:block).
  //    Sekcja skierowań jest przerysowywana po każdym zapisie — menu też.
  //  - f_dodaj_skier('','1') → uf_ajax skierowanie_diag_html → f_pokaz → okno
  //    span#dodawanieSkierowania; skrypt okna klika NFZ → p_ustaw_umowe →
  //    fr_eskiero_szukaj_umowy: #skie_umowa_nfz.empty().append(); równolegle
  //    produkty_pobierz → fr_skie_prod_pobierz: g_skie_xmlprod = rXml (idzie do zapisu).
  //  - pola: #skier_typ_w (Nazwa badania, zwykły tekst; Serum przy focusout dopisuje cel
  //    przez f_skier_diag_cel_dopisz('BADANIE', …) → „Nazwa badania: …”),
  //    #skier_nazwa_t/_w/_b (pracownia ze słownika: podpowiedz / id / wlasny),
  //    #skier_icd10_t/_w/_o (rozpoznanie główne; f_uni_icd10_wstaw), domyślnie
  //    eSkierowanie ✓, NFZ ✓, umowa, personel z wizyty, data dziś.
  //  - „Podpisz i drukuj” = href javascript:f_zapisz_skier_diag(0,'',<personel>,'T','W'):
  //    confirm „Nie podano kodu procedury ICD-9…” (odpowiada handleConfirm wyżej) → zapis →
  //    okno zamknięte → podpis CDA (moduł CDA) → wysyłka → „Wynik operacji” → wydruk.
  // Tu: przyciski dokładane przy każdym kliknięciu „Dodaj” (capture, zanim Serum pokaże
  // menu) do środka pozycji menu, position:absolute left:100% — bez kosztu w ticku.
  // Bez rozpoznania głównego (#wizb_rozpoznanie_1_w, ten sam, który Serum samo wysyła
  // jako [[4001]]) zamiast przycisków „brak ICD10”. Klik = dokładnie to, co robi
  // użytkownik: pozycja menu, czekanie na umowę i produkty, wypełnienie pól funkcjami
  // Serum, klik „Podpisz i drukuj”. Gdy coś się nie zgadza — okno zostaje do ręcznej
  // poprawki, nic nie jest wysyłane.
  function skierPracowniaStronie() {
    if (window.__serumUiSkierPracownia) return;
    window.__serumUiSkierPracownia = 1;
    var zglos = function (tekst) {
      try { document.dispatchEvent(new CustomEvent('serum-skier-pracownia', { detail: tekst })); } catch (e) {}
    };
    var BADANIA = ['Holter RR 24h', 'ECHO serca', 'Próba wysiłkowa'];
    // Słownik Serum ap_wyszukiwarki_nowe.pracownie_diagnostyczne (zrzut 02.12):
    // <placowka nazwa="Inne pracownie diagnostyczne lub zabiegowe" id="7998"
    //  podpowiedz="Inne pracownie diagnostyczne lub zabiegowe 7998" wlasny="0"/>
    var PRACOWNIA = { t: 'Inne pracownie diagnostyczne lub zabiegowe 7998', w: '7998', b: '0' };
    var KLASA = 'serum-ui-skier-szybkie';
    var POZYCJA = 'a.a_akc_wiecej[onclick="f_dodaj_skier(\'\',\'1\')"]';
    var ICD10 = /^[A-Z]\d{2}(\.\d{1,2})?$/;
    var LIMIT_MS = 20000;
    var wTrakcie = false;
    var el = function (id) { return document.getElementById(id); };
    var html = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };

    var rozpoznanie = function () {
      var w = el('wizb_rozpoznanie_1_w');
      var kod = w ? String(w.value || '').trim() : '';
      if (!ICD10.test(kod)) return null;
      var o2 = el('wizb_rozpoznanie_1_o2'), o = el('wizb_rozpoznanie_1_o');
      return { kod: kod, opis: (o2 && o2.textContent.trim()) || (o && o.textContent.trim()) || '' };
    };

    var wstawPrzyciski = function () {
      var menu = el('skie_guziki_dodawanie');
      if (!menu) { zglos('L|brak menu #skie_guziki_dodawanie — przyciski pominięte'); return; }
      var poz = menu.querySelector(POZYCJA);
      if (!poz) { zglos('L|brak pozycji „Do pracowni diagnostycznej” w menu — przyciski pominięte'); return; }
      var stary = poz.getElementsByClassName(KLASA)[0];
      if (stary) stary.remove();
      var r = rozpoznanie();
      // Wygląd jak pozycje menu (style Serum + filtr ciemnego motywu na <html>).
      var cs = getComputedStyle(poz);
      var box = document.createElement('span');
      box.className = KLASA;
      box.style.cssText = 'position:absolute;left:100%;top:0;bottom:0;display:flex;align-items:center;gap:3px;padding-left:3px;white-space:nowrap;cursor:default;';
      var styl = function (b) {
        b.style.backgroundColor = cs.backgroundColor;
        b.style.color = cs.color;
        b.style.font = cs.font;
        b.style.padding = cs.padding;
        b.style.border = cs.border;
        b.style.whiteSpace = 'nowrap';
      };
      if (!r) {
        var brak = document.createElement('span');
        brak.className = KLASA + '-brak';
        brak.textContent = 'brak ICD10';
        brak.title = 'Brak rozpoznania głównego ICD10 w DANE WIZYTY';
        styl(brak);
        brak.style.opacity = '0.6';
        brak.style.fontStyle = 'italic';
        box.appendChild(brak);
      } else {
        BADANIA.forEach(function (nazwa) {
          var b = document.createElement('span');
          b.className = KLASA + '-btn';
          b.textContent = nazwa;
          b.title = 'Wystaw e-skierowanie „' + nazwa + '” (ICD10 ' + r.kod + '), podpisz i drukuj';
          styl(b);
          b.style.cursor = 'pointer';
          b.addEventListener('click', function () {
            jQ(menu).hide();
            wystaw(nazwa);
          });
          box.appendChild(b);
        });
      }
      // Klik w przycisk (i w „brak ICD10”) nie może dojść do pozycji menu — ta otworzyłaby
      // puste okno skierowania — ani do menu (toggle) i domyślnej akcji <a>.
      box.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); });
      poz.style.position = 'relative';
      poz.appendChild(box);
    };

    var wystaw = function (nazwa) {
      if (wTrakcie) { zglos('I|poprzednie skierowanie jeszcze się wystawia'); return; }
      var r = rozpoznanie();
      if (!r) { zglos('B|brak ICD10 — w DANE WIZYTY nie ma rozpoznania głównego; nic nie wystawiono'); return; }
      if (typeof f_dodaj_skier !== 'function' || typeof f_uni_icd10_wstaw !== 'function') { zglos('B|brak funkcji Serum (f_dodaj_skier / f_uni_icd10_wstaw) — nic nie wystawiono'); return; }
      var t = el('dodawanieSkierowania');
      if (t && t.getClientRects().length) { zglos('B|okno skierowania jest już otwarte — nic nie wystawiono'); return; }
      wTrakcie = true;
      var t0 = performance.now();
      var xmlPrzed = typeof g_skie_xmlprod !== 'undefined' ? g_skie_xmlprod : undefined;
      var umowaOdswiezona = false;
      var koniec = false;
      // Obserwator tylko na czas wystawiania (≤ 20 s): odświeżenie umowy NFZ
      // (fr_eskiero_szukaj_umowy) to zmiana dzieci #skie_umowa_nfz. Założony przed
      // f_dodaj_skier, więc nie przegapi szybkiej odpowiedzi.
      var obs = new MutationObserver(function (recs) {
        for (var i = 0; i < recs.length; i++) if (recs[i].target.id === 'skie_umowa_nfz') umowaOdswiezona = true;
      });
      obs.observe(document.body, { childList: true, subtree: true });
      var stanCzekania = function () {
        var x = typeof g_skie_xmlprod !== 'undefined' ? g_skie_xmlprod : undefined;
        return 'okno ' + (el('skier_typ_w') ? 'jest' : 'brak') + ', umowa ' + (umowaOdswiezona ? 'odświeżona' : 'czeka') +
          ', produkty ' + (x && typeof x === 'object' && x !== xmlPrzed ? 'są' : 'czekają');
      };
      var zakoncz = function (tekst) {
        if (koniec) return;
        koniec = true;
        obs.disconnect();
        clearInterval(iv);
        wTrakcie = false;
        zglos(tekst);
      };
      var iv = setInterval(function () {
        if (koniec) return;
        if (performance.now() - t0 > LIMIT_MS) { zakoncz('B|okno skierowania nie było gotowe w ' + LIMIT_MS / 1000 + ' s (' + stanCzekania() + ') — nic nie wysłano'); return; }
        if (!el('dodawanieSkierowania') || !el('skier_typ_w')) return;
        var typ = el('typ_skierowania');
        if (!typ || typ.value !== 'DIAG') { zakoncz('B|otwarte okno to nie skierowanie do pracowni (typ „' + (typ ? typ.value : '?') + '”) — nic nie wysłano'); return; }
        var nfz = el('skier_spec_dod_realiz_w');
        var umowa = el('skie_umowa_nfz');
        if (nfz && nfz.checked && (!umowaOdswiezona || !umowa || !umowa.value)) return;
        var x = typeof g_skie_xmlprod !== 'undefined' ? g_skie_xmlprod : undefined;
        if (!x || typeof x !== 'object' || x === xmlPrzed) return;
        var gotowe = Math.round(performance.now() - t0);
        // --- wypełnienie, jak użytkownik ---
        var brakPola = ['skier_nazwa_t', 'skier_nazwa_w', 'skier_nazwa_b', 'skier_icd10_t', 'skier_icd10_w', 'skier_icd10_o', 'skier_cel_w', 'chk_czy_eskierowanie']
          .filter(function (id) { return !el(id); });
        if (brakPola.length) { zakoncz('B|w oknie brak pól ' + brakPola.join(', ') + ' — nic nie wysłano, okno zostaje'); return; }
        el('skier_typ_w').value = nazwa;
        if (typeof f_skier_diag_cel_dopisz === 'function') f_skier_diag_cel_dopisz('BADANIE', nazwa);
        el('skier_nazwa_t').value = PRACOWNIA.t;
        el('skier_nazwa_w').value = PRACOWNIA.w;
        el('skier_nazwa_b').value = PRACOWNIA.b;
        f_uni_icd10_wstaw('skier_icd10', r.kod, html(r.opis));
        // --- kontrola przed wysłaniem ---
        var bledy = [];
        if (el('skier_typ_w').value !== nazwa) bledy.push('nazwa badania');
        if (el('skier_nazwa_w').value !== PRACOWNIA.w) bledy.push('pracownia');
        if (el('skier_icd10_w').value !== r.kod) bledy.push('ICD10');
        if (!el('chk_czy_eskierowanie').checked) bledy.push('eSkierowanie niezaznaczone');
        if (!nfz || !nfz.checked) bledy.push('NFZ niezaznaczone');
        var okno = el('dodawanieSkierowania').closest('.przegladarka') || document;
        var podpisz = null;
        var linki = okno.querySelectorAll('a.a_akc');
        for (var i = 0; i < linki.length && !podpisz; i++) {
          var h = linki[i].getAttribute('href') || '';
          if (/^javascript:f_zapisz_skier_diag\(0, ?'',\s*'\d*',\s*'T',\s*'W'\)$/.test(h)) podpisz = linki[i];
        }
        if (!podpisz) bledy.push('brak „Podpisz i drukuj”');
        if (bledy.length) { zakoncz('B|' + bledy.join(', ') + ' — wypełnione, ale NIE wysłane; dokończ w oknie'); return; }
        var cel = el('skier_cel_w').value;
        podpisz.click();
        zakoncz('O|wystawiam „' + nazwa + '”, ICD10 ' + r.kod + ', pracownia ' + PRACOWNIA.w +
          (cel ? '' : ', cel badania pusty (ustawienie Serum)') + ' — podpis i wydruk jak zwykle (okno gotowe po ' + gotowe + ' ms)');
        // Potwierdzenie w logu: Serum zamyka okno dopiero po udanym zapisie (f_powrot_eskiero).
        var tz = performance.now();
        var iv2 = setInterval(function () {
          var otwarte = el('dodawanieSkierowania');
          if (!otwarte) { clearInterval(iv2); zglos('L|zapisano „' + nazwa + '” (okno zamknięte po ' + Math.round(performance.now() - tz) + ' ms)'); }
          else if (performance.now() - tz > 15000) { clearInterval(iv2); zglos('B|okno skierowania wciąż otwarte 15 s po „Podpisz i drukuj” — sprawdź komunikat Serum'); }
        }, 250);
      }, 100);
      zglos('L|„' + nazwa + '”: otwieram okno (ICD10 ' + r.kod + ')');
      try {
        // async w Serum (przy nowej wizycie najpierw wiz_zapisz) — błąd przychodzi jako odrzucenie.
        var p = f_dodaj_skier('', '1');
        if (p && typeof p.then === 'function') p.then(null, function (e) { zakoncz('B|f_dodaj_skier: ' + (e && e.message || e) + ' — nic nie wysłano'); });
      } catch (e) {
        zakoncz('B|f_dodaj_skier: ' + (e && e.message || e) + ' — nic nie wysłano');
      }
    };

    // „Dodaj” w SKIEROWANIA / ZLECENIA: capture, więc przyciski są w menu, zanim
    // uf_pokaz_guziki je pokaże (href javascript: rusza po obsłudze zdarzenia).
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (t && t.id === 'skie_a_akc_plusik') wstawPrzyciski();
    }, true);
  }

  wstrzyknijDoStrony(skierPracowniaStronie);

  // Zgłoszenia: „O|…” wysłane, „I|…” informacja, „B|…” błąd (komunikat), „L|…” tylko log.
  document.addEventListener('serum-skier-pracownia', (e) => {
    const s = String(e.detail || '');
    const rodzaj = s.slice(0, 2);
    const tekst = /^[OIBL]\|/.test(rodzaj) ? s.slice(2) : s;
    dbg('modSkierPracownia: ' + tekst);
    if (rodzaj === 'L|') return;
    const krotko = tekst.replace(/ \((okno gotowe|odpowiedź) .*\)$/, '');
    const opcje = { durationMs: rodzaj === 'B|' ? 7000 : 3500 };
    if (rodzaj === 'B|') opcje.tlo = '#c62828';
    const kotwica = document.getElementById('skie_a_akc_plusik');
    if (kotwica?.isConnected && kotwica.getClientRects().length) opcje.anchorRect = kotwica.getBoundingClientRect();
    showToast(rodzaj === 'B|' ? 'Skierowanie: ' + krotko : krotko.charAt(0).toUpperCase() + krotko.slice(1), opcje);
  });

  function ipomOpcjaJest(sel, wartosc, tekst) {
    for (const o of sel.options) if (o.value === wartosc) return normLabel(o.text) === tekst;
    return false;
  }

  // --- IPOM: przyciski własnych szablonów obok „Szablony” (3.207) ---
  // Dane: ipomjs.js 05.11, ipom-esc-diag 19.11, ipom-szablony-diag 08.12.2026 (struktura/ipom.md):
  //  - „Szablony” (button.x-templateIPOM, ostatni z przycisków karty) → ser.openPopupAjax(ctx +
  //    "/ipom/mainTemplateIPOM?institutionId=" + #basicInformationInstitutionId, null, "templateIPOM");
  //    odpowiedź = gotowy HTML okna: table.list z kolumnami „Nazwa szablonu” i „Personel”,
  //    „Wstaw” = onclick="ser.ipom.templateAddIPOM(id)" (działa też bez otwartego okna);
  //  - „Usun” otwiera okno od nowa, zapis szablonu to POST /ipom/saveTemplateIPOM.
  // Własny = kolumna „Personel” to osoba prowadząca wizytę (personelWizyty). Przyciski od razu
  // z ostatniej listy, a w tle to samo żądanie; lista odświeża się też z okna szablonów
  // (także po „Usun”) i po zapisaniu szablonu.
  const IPOM_SZABLONY_ID = 'serum-ui-ipom-szablony';
  let ipomSzablony = null;     // [{ nazwa, personel, wstaw }] — wszyscy autorzy, kolejność Serum
  let ipomSzablonyForm = null; // karta, na której mają być przyciski
  let ipomSzablonyOkno = null; // ostatnio przeczytane #templateIPOM

  function ipomSzablonyStronie() {
    if (window.__serumUiIpomSzablony) return;
    var zglos = function (typ, tekst) {
      try { document.dispatchEvent(new CustomEvent(typ, { detail: tekst })); } catch (e) {}
    };
    var pobierz = function () {
      var ser = window.ser;
      var idinst = (document.getElementById('basicInformationInstitutionId') || {}).value;
      if (!ser || !ser.ajax || typeof ser.ajax.getHtml !== 'function' || typeof ser.contextPath !== 'function') return 'brak ser.ajax.getHtml';
      if (!idinst) return 'brak institutionId karty';
      var zaslona = document.getElementsByClassName('curtain').length;
      ser.ajax.getHtml(ser.contextPath() + '/ipom/mainTemplateIPOM?institutionId=' + idinst, null, function (result) {
        if (typeof result === 'string') zglos('serum-ipom-szablony', result);
        else zglos('serum-ipom-szablony-log', 'nieoczekiwana odpowiedź (' + typeof result + ')');
      });
      // Bez zasłony nad kartą, jak przy wywiadzie ogólnym; cudzej nie ruszamy.
      if (!zaslona) { try { ser.curtainOff(); } catch (e) {} }
      return 'OK';
    };
    window.__serumUiIpomSzablony = function () {
      var $Q = window.$Q;
      if (typeof $Q === 'function') {
        $Q(document).off('ajaxSuccess.serumUiSzablony').on('ajaxSuccess.serumUiSzablony', function (e, xhr, ust) {
          if (!ust || String(ust.url).indexOf('/ipom/saveTemplateIPOM') < 0) return;
          zglos('serum-ipom-szablony-log', 'zapisano szablon — odświeżam: ' + pobierz());
        });
      }
      return pobierz();
    };
  }

  wstrzyknijDoStrony(ipomSzablonyStronie);

  // Lista z tabeli okna szablonów; null = to nie ta tabela.
  function ipomSzablonyCzytaj(korzen) {
    const tab = korzen.querySelector('table.list');
    const nagl = tab?.tHead?.rows[0];
    if (!nagl) return null;
    let kolN = -1, kolP = -1;
    for (let i = 0; i < nagl.cells.length; i++) {
      const t = normLabel(nagl.cells[i].textContent);
      if (t === 'Nazwa szablonu') kolN = i;
      else if (t === 'Personel') kolP = i;
    }
    if (kolN < 0 || kolP < 0) return null;
    const lista = [];
    for (const tr of tab.querySelectorAll('tbody > tr')) {
      const wstaw = tr.querySelector('button[onclick^="ser.ipom.templateAddIPOM("]')?.getAttribute('onclick') || '';
      const id = /^ser\.ipom\.templateAddIPOM\((\d+)\);?$/.exec(wstaw.trim())?.[1];
      if (id) lista.push({ id, nazwa: normLabel(tr.cells[kolN]?.textContent), personel: normLabel(tr.cells[kolP]?.textContent) });
    }
    return lista;
  }

  function ipomSzablonyRysuj(skad) {
    if (!ipomSzablony || !ipomSzablonyForm?.isConnected) return;
    const przycisk = document.querySelector('button.x-templateIPOM');
    if (!przycisk) { dbg('modIpomSzablony: brak przycisku „Szablony”'); return; }
    const personel = personelWizyty();
    const slowa = new Set(slowaNazwiska(personel || ''));
    const moje = ipomSzablony.filter((s) => {
      const sl = slowaNazwiska(s.personel);
      return sl.length >= 2 && sl.every((x) => slowa.has(x));
    });
    const klucz = JSON.stringify(moje.map((s) => [s.id, s.nazwa]));
    const stary = document.getElementById(IPOM_SZABLONY_ID);
    if (stary && stary.dataset.klucz === klucz && stary.previousElementSibling === przycisk) return;
    stary?.remove();
    if (moje.length) {
      const span = document.createElement('span');
      span.id = IPOM_SZABLONY_ID;
      span.dataset.klucz = klucz;
      span.style.marginLeft = '24px';
      for (const s of moje) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'button';
        b.style.marginRight = '3px';
        b.textContent = s.nazwa || '(bez nazwy)';
        b.title = 'Wstaw szablon „' + s.nazwa + '”';
        // W kontekście strony, jak „Wstaw” w oknie; drugi klik dwukliku nie wstawia ponownie.
        b.setAttribute('onclick', 'if (event.detail < 2) ser.ipom.templateAddIPOM(' + s.id + ')');
        span.appendChild(b);
      }
      przycisk.after(span);
    }
    dbg('modIpomSzablony: ' + skad + ' — własnych ' + moje.length + ' z ' + ipomSzablony.length +
      (personel ? '' : ', BRAK pola „Personel” w nagłówku wizyty'));
  }

  document.addEventListener('serum-ipom-szablony', (e) => {
    const t = document.createElement('template');
    t.innerHTML = String(e.detail || '');
    const lista = ipomSzablonyCzytaj(t.content);
    if (!lista) { dbg('modIpomSzablony: w odpowiedzi brak tabeli szablonów'); return; }
    ipomSzablony = lista;
    ipomSzablonyRysuj('pobrane w tle');
  });
  document.addEventListener('serum-ipom-szablony-log', (e) => dbg('modIpomSzablony: ' + String(e.detail || '')));
  document.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('#' + IPOM_SZABLONY_ID + ' button') : null;
    if (b) dbg('modIpomSzablony: klik „' + b.textContent + '”');
  }, true);

  // Okno szablonów otwarte przez użytkownika albo ponownie po „Usun”.
  function ipomSzablonyZOkna() {
    const okno = document.getElementById('templateIPOM');
    if (!okno || okno === ipomSzablonyOkno) return;
    const lista = ipomSzablonyCzytaj(okno);
    if (!lista) return;
    ipomSzablonyOkno = okno;
    ipomSzablony = lista;
    ipomSzablonyRysuj('z okna szablonów');
  }

  function ipomSzablonyStart(form) {
    ipomSzablonyForm = form;
    ipomSzablonyRysuj('z pamięci');
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    let w;
    try { w = typeof uw.__serumUiIpomSzablony === 'function' ? uw.__serumUiIpomSzablony() : 'brak kodu strony'; }
    catch (e) { w = 'wyjątek: ' + (e?.message || e); }
    if (w !== 'OK') dbg('modIpomSzablony: NIEAKTYWNE — ' + w);
  }

  function modIpomKarta() {
    const form = document.getElementById('formIPOM');
    if (!form) return;
    if (form === ipomSzablonyForm) ipomSzablonyZOkna();
    if (ipomKartyObsluzone.has(form)) return;
    const strat = document.getElementById('dataBasicIPOMidSatisfaction');
    const plus = form.querySelector('button.x-ipomControlVisit');
    if (!strat || !plus) return;
    ipomKartyObsluzone.add(form);

    const pole = (id) => document.getElementById(id)?.value;
    const typ = pole('basicInformationTypeIpom');
    const idIpom = pole('basicInformationIdIpom');
    if (typ !== 'I' || strat.disabled) {
      dbg('modIpomKarta: ' + (strat.disabled ? 'podgląd' : 'karta typu „' + typ + '” (nie IPOM)') + ' — bez zmian');
      return;
    }

    // Terminy nowych wierszy — także w kopii (badania dodane ręcznie), i przed
    // naszym „+” poniżej, żeby ten wiersz też przeszedł przez owinięcie.
    const zrobione = [];
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    let terminy;
    try {
      terminy = typeof uw.__serumUiIpomTerminy === 'function' ? uw.__serumUiIpomTerminy() : 'brak kodu strony';
    } catch (e) {
      terminy = 'wyjątek: ' + (e?.message || e);
    }
    if (terminy !== 'OK') zrobione.push('terminy nowych wierszy NIEAKTYWNE — ' + terminy);
    // Rozpoznania z „Wywiadu ogólnego” — przy tworzeniu IPOM-u: nowa karta i kopia
    // (kopia też jest nowym IPOM-em; jej rozpoznania z kopiowanego zostają, wywiad dochodzi).
    if (!idIpom) {
      let wywiad;
      try {
        wywiad = typeof uw.__serumUiIpomWywiad === 'function'
          ? uw.__serumUiIpomWywiad(pole('basicInformationNewIPOM') === 'N' ? 'kopia' : 'nowa')
          : 'brak kodu strony';
      } catch (e) {
        wywiad = 'wyjątek: ' + (e?.message || e);
      }
      zrobione.push(wywiad === 'OK' ? 'wywiad ogólny pobierany w tle' : 'wywiad ogólny NIEAKTYWNY — ' + wywiad);
    }
    ipomSzablonyStart(form);
    if (!idIpom && pole('basicInformationNewIPOM') === 'N') {
      zrobione.unshift('kopia (Serum wypełnia ją z kopiowanego IPOM-u) — bez stratyfikacji i wizyty');
      dbg('modIpomKarta: ' + zrobione.join(', '));
      return;
    }

    if (strat.value === '') {
      if (ipomOpcjaJest(strat, 'S', 'stabilny')) {
        strat.value = 'S';
        zrobione.push('stratyfikacja „stabilny”');
      } else {
        zrobione.push('BRAK opcji S = „stabilny”');
      }
    }
    if (!form.querySelector('tr.x-ipomControlVisitRow')) {
      plus.click(); // przez owinięte createNewRowControlVisit — termin już ustawiony
      const plan = form.querySelector('tr.x-ipomControlVisitRow select.x-ipomControlVisitTypeOfTerm');
      if (!plan) {
        zrobione.push('po „+” brak wiersza wizyty kontrolnej');
      } else if (plan.value === '3') {
        zrobione.push('wizyta kontrolna „Po wykonaniu zleconych badań”');
      } else if (!ipomOpcjaJest(plan, '3', 'Po wykonaniu zleconych badań')) {
        zrobione.push('wizyta kontrolna dodana, BRAK opcji 3 = „Po wykonaniu zleconych badań”');
      } else {
        plan.value = '3';
        plan.dispatchEvent(new Event('change', { bubbles: true }));
        zrobione.push('wizyta kontrolna „Po wykonaniu zleconych badań”');
      }
    }
    dbg('modIpomKarta: ' + (idIpom ? 'edycja' : 'nowa') + ' — ' + (zrobione.join(', ') || 'nic do uzupełnienia'));
  }

  // --- DANE WIZYTY: szablony jednym kliknięciem pod „Szablon” (3.208) ---
  // Dane: wizyta-szablony-diag 31.12.2026 (~/serum-audyt, struktura/edycja-wizyty.md):
  //  - „Szablon” = a.a_akc[href="javascript:wizb_f_szablony_html()"] w td.td_wiznow_gora; kod okna
  //    doładowuje uf_ajax_js("wizyta_biezaca_szablony_js", …), lista „Moje szablony” to
  //    uf_ajax("ap_wizyty_nowe_szablony.biezaca_szablony_lista", …) → HTML z table.wiersz;
  //  - pozycje szablonu = 5 checkboxów name="wizbsz<id>" z treścią w alt; „Dołącz” =
  //    wizbsz_wstaw_szablon('wizbsz<id>', 'dolacz'): teksty dopisuje na końcu pól, kody ICD-10
  //    wpisuje w miejsce rozpoznań 1–6 (także przy „Dołącz”), na końcu uf_schowaj_div().
  // Tu to samo bez okna: świeża lista przy kliknięciu, checkboxy szablonu na chwilę do ukrytego
  // div-a, wywołanie funkcji Serum z wyłączonym uf_schowaj_div — inaczej zamknęłaby wizytę.
  const WIZ_SZABLONY_ID = 'serum-ui-wiz-szablony';
  const WIZ_SZABLONY = [
    ['B', 'Badanie neurologiczne'],
    ['T', 'Badanie tarczycy'],
    ['Id', 'Infekcja dziecko'],
    ['I', 'Infekcja wirusowa'],
    ['M', 'Zalecenia metaboliczne'],
  ];

  function wizSzablonyStronie() {
    if (window.__serumUiWizSzablon) return;
    var zglos = function (tekst) {
      try { document.dispatchEvent(new CustomEvent('serum-wiz-szablon', { detail: tekst })); } catch (e) {}
    };
    var norm = function (t) { return String(t || '').replace(/\s+/g, ' ').trim(); };
    var wartosc = function (id) { return (document.getElementById(id) || {}).value || ''; };
    var trwa = null; // { nazwa, form, pacjent, kontakt, straz }

    var dolacz = function (rTxt, z) {
      if (!z.form.isConnected || document.getElementById('id_form_wizyta') !== z.form ||
          wartosc('wiz_e_pacjent_w') !== z.pacjent || wartosc('hid_idkontaktu') !== z.kontakt) return 'B|w międzyczasie zmieniła się wizyta — nic nie dodano';
      var t = document.createElement('template');
      t.innerHTML = rTxt;
      var linki = t.content.querySelectorAll('a[onclick^="wizbsz_wstaw_szablon("]');
      var dokladne = [], zaczyna = [];
      for (var i = 0; i < linki.length; i++) {
        var m = /^wizbsz_wstaw_szablon\('(wizbsz\d+)', 'dolacz'\)/.exec(linki[i].getAttribute('onclick'));
        var w = m && linki[i].closest('tr');
        if (!w || !w.cells[1]) continue;
        var n = norm(w.cells[1].textContent);
        if (n === z.nazwa) dokladne.push({ grupa: m[1], nazwa: n });
        else if (n.indexOf(z.nazwa + ' ') === 0) zaczyna.push({ grupa: m[1], nazwa: n });
      }
      var pas = dokladne.length ? dokladne : zaczyna;
      if (!pas.length) return 'B|nie ma szablonu „' + z.nazwa + '” w „Moje szablony”';
      if (pas.length > 1) return 'B|kilka szablonów pasuje do „' + z.nazwa + '” — wybierz w oknie „Szablon”';
      var grupa = pas[0].grupa;
      if (document.getElementsByName(grupa).length) return 'B|okno szablonów jest otwarte — nic nie dodano';
      var schowek = document.createElement('div');
      schowek.style.display = 'none';
      var pola = t.content.querySelectorAll('input[name="' + grupa + '"]');
      if (pola.length !== 5 || pola[4].id !== grupa + '_icd10_w') return 'B|nieznana budowa szablonu — użyj okna „Szablon”';
      for (var j = 0; j < pola.length; j++) schowek.appendChild(document.importNode(pola[j], true));
      var kody = pola[4].alt.split('|');
      var zmiany = [];
      for (var k = 0; k < 6; k++) {
        var stary = norm(wartosc('wizb_rozpoznanie_' + (k + 1) + '_t'));
        if (kody[k] && stary && stary !== kody[k]) zmiany.push(stary + ' → ' + kody[k]);
      }
      var oryg = window.uf_schowaj_div;
      document.body.appendChild(schowek);
      try {
        window.uf_schowaj_div = function () {};
        window.wizbsz_wstaw_szablon(grupa, 'dolacz');
      } finally {
        window.uf_schowaj_div = oryg;
        schowek.remove();
      }
      return (zmiany.length ? 'Z|' : 'O|') + 'dołączono „' + pas[0].nazwa + '”' + (zmiany.length ? '; zmienione rozpoznanie: ' + zmiany.join(', ') : '');
    };

    var koniec = function (z, wynik) {
      if (trwa !== z) return;
      clearTimeout(z.straz);
      trwa = null;
      zglos(wynik);
    };
    // Callbacki uf_ajax_js / uf_ajax (Serum woła je przez eval tekstu).
    window.__serumUiWizSzablonJs = function () {
      var z = trwa;
      if (!z) return;
      if (typeof window.wizbsz_wstaw_szablon !== 'function') { koniec(z, 'B|Serum nie wczytało obsługi szablonów'); return; }
      window.uf_ajax('ap_wizyty_nowe_szablony.biezaca_szablony_lista', z.dane + '[[2000]]1[[2001]]20[[2002]]20[[2003]]10',
        'window.__serumUiWizSzablonLista(rTxt,' + z.nr + ')');
    };
    window.__serumUiWizSzablonLista = function (rTxt, nr) {
      var z = trwa;
      if (!z || z.nr !== nr) return; // spóźniona odpowiedź
      var wynik;
      try { wynik = dolacz(String(rTxt), z); } catch (e) { wynik = 'B|wyjątek ' + (e && e.message || e); }
      koniec(z, wynik);
    };
    var nr = 0;
    window.__serumUiWizSzablon = function (nazwa) {
      if (trwa) return 'trwa poprzednie';
      var form = document.getElementById('id_form_wizyta');
      var os = /"ap_wizyty_nowe_szablony\.biezaca_szablony_js"[\s\S]*\[\[302\]\](\d+)/.exec(String(window.wizb_f_szablony_html));
      if (!form || !os || typeof window.uf_ajax !== 'function' || typeof window.uf_ajax_js !== 'function' || typeof window.uf_pobierz_par !== 'function') return 'nieznany kod Serum — użyj okna „Szablon”';
      var par = function (n) { return '[[' + n + ']]' + window.uf_pobierz_par('dm_wejsciowe_parametry', n); };
      var z = { nr: ++nr, nazwa: nazwa, form: form, pacjent: wartosc('wiz_e_pacjent_w'), kontakt: wartosc('hid_idkontaktu') };
      z.dane = 'p=DEF2]]2' + par(242) + par(253) + '[[302]]' + os[1] + par(733);
      z.straz = setTimeout(function () { koniec(z, 'B|Serum nie odpowiedziało w 15 s — nic nie dodano'); }, 15000);
      trwa = z;
      window.uf_ajax_js('wizyta_biezaca_szablony_js', 'ap_wizyty_nowe_szablony.biezaca_szablony_js', z.dane, 'window.__serumUiWizSzablonJs()');
      return 'OK';
    };
  }

  wstrzyknijDoStrony(wizSzablonyStronie);

  function wizSzablonToast(tekst, tlo, durationMs) {
    const opcje = { durationMs };
    if (tlo) opcje.tlo = tlo;
    const kotwica = document.getElementById(WIZ_SZABLONY_ID)?.firstElementChild;
    if (kotwica?.getClientRects().length) opcje.anchorRect = kotwica.getBoundingClientRect();
    showToast(tekst.charAt(0).toUpperCase() + tekst.slice(1), opcje);
  }

  // „O|…” dołączono, „Z|…” dołączono i zastąpiono rozpoznanie, „B|…” błąd.
  document.addEventListener('serum-wiz-szablon', (e) => {
    const s = String(e.detail || '');
    const tekst = s.slice(2);
    dbg('modWizSzablony: ' + tekst);
    if (s.startsWith('B|')) wizSzablonToast('Szablon: ' + tekst, '#c62828', 6000);
    else if (s.startsWith('Z|')) wizSzablonToast(tekst, '#b26a00', 6000);
    else wizSzablonToast(tekst, '', 2000);
  });

  function modWizSzablony() {
    const sekcja = document.getElementById('id_divcalosc');
    if (!sekcja || document.getElementById(WIZ_SZABLONY_ID)) return;
    const szablon = sekcja.querySelector('td.td_wiznow_gora > a.a_akc[href="javascript:wizb_f_szablony_html()"]');
    if (!szablon) return;
    // Zerowy znacznik przed „Szablon”, przyciski absolutnie pod nim — układ strony bez zmian.
    const span = document.createElement('span');
    span.id = WIZ_SZABLONY_ID;
    span.style.cssText = 'position:relative;display:inline-block;width:0;height:0;';
    const rzad = document.createElement('span');
    rzad.style.cssText = 'position:absolute;left:0;top:11px;white-space:nowrap;z-index:1;';
    for (const [litera, nazwa] of WIZ_SZABLONY) {
      const a = document.createElement('a');
      a.className = 'a_akc';
      a.style.cssText = 'display:inline-block;box-sizing:border-box;min-width:23px;margin:0 3px 0 0;padding:1px 5px;font-size:13px;line-height:17px;text-align:center;cursor:pointer;';
      a.textContent = litera;
      a.title = 'Dołącz szablon „' + nazwa + '”';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        if (e.detail > 1) return; // drugi klik dwukliku nie dopisuje ponownie
        const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        let w;
        try { w = typeof uw.__serumUiWizSzablon === 'function' ? uw.__serumUiWizSzablon(nazwa) : 'brak kodu strony'; }
        catch (err) { w = 'wyjątek: ' + (err?.message || err); }
        dbg('modWizSzablony: klik ' + litera + ' — ' + w);
        if (w !== 'OK' && w !== 'trwa poprzednie') wizSzablonToast('Szablon: ' + w, '#c62828', 6000);
      });
      rzad.appendChild(a);
    }
    span.appendChild(rzad);
    szablon.before(span);
  }

  // --- LOGOWANIE DO PUE (auto-PIN przy eZLA) ---

  // PIN nie siedzi w kodzie (skrypt jest w publicznym repozytorium) — trzymany
  // w pamięci Tampermonkeya. Pytamy o niego raz, przy pierwszej potrzebie;
  // zmiana przez menu „Ustaw PIN do PUE ZUS (Serum)”.
  const KLUCZ_PUE_PIN = 'serum_pue_pin';
  let puePinPytano = false;
  // Ustawiane, gdy serwer odrzuci logowanie (odpowiedź inna niż „OK”). Przy
  // złym PIN-ie każde kolejne okno byłoby kolejną nieudaną próbą — prosta
  // droga do blokady konta w PUE. Zdejmuje to zapisanie PIN-u z menu albo
  // przeładowanie strony.
  let pueAutoPinWstrzymany = false;

  function zapytajOPuePin() {
    const wpisany = window.prompt('PIN do PUE ZUS (Serum) — zostanie zapamiętany w menedżerze skryptów (Violentmonkey):', '');
    if (wpisany == null) return '';
    const kod = wpisany.trim();
    if (!/^\d{4,}$/.test(kod)) {
      window.alert('PIN musi składać się z cyfr — nie zapisano.');
      return '';
    }
    GM_setValue(KLUCZ_PUE_PIN, kod);
    pueAutoPinWstrzymany = false;
    return kod;
  }

  function puePin() {
    const kod = GM_getValue(KLUCZ_PUE_PIN, '');
    if (kod) return kod;
    if (puePinPytano) return '';
    puePinPytano = true;
    return zapytajOPuePin();
  }

  GM_registerMenuCommand?.('Ustaw PIN do PUE ZUS (Serum)', () => {
    if (zapytajOPuePin()) window.alert('Zapisano PIN do PUE ZUS.');
  });

  // --- EZLA: PIN i „Pobierz dane z ZUS” sterowane odpowiedziami serwera ---
  //
  // Kod Serum (funkcje strony zrzucone z konsoli 19.10.2026) rozstrzyga to,
  // co do 3.116.0 było wnioskowane z czasów w logu:
  //   fr_ezla_form(…, 'B')       → f_ezla_sprawdz_sesje('T')   [ap_zla.sprawdz_sesje]
  //   fr_ezla_sprawdz_sesje       → „OK”: Serum SAMO woła f_elza_pobierz_dane_z_zus(),
  //                                 inaczej f_ezla_zaloguj() → okno PIN
  //   f_ezla_zaloguj(txt)         → [ap_zla.zalogujzus_html] → okno PIN, o ile pola
  //                                 PIN nie ma w DOM (sprawdzane przed i po żądaniu)
  //   f_ezla_zaloguj2()           → uf_schowaj_div() — okno PIN znika OD RAZU, przed
  //                                 odpowiedzią — i dopiero [ap_zla.zalogujzus]
  //   fr_ezla_zaloguj2('OK')      → nic (wywołanie f_ezla_sprawdz_sesje zakomentowane)
  //   f_elza_pobierz_dane_z_zus() → 3–4 RÓWNOLEGŁE [ap_zla_zus.*]; każda odpowiedź
  //                                 „BLAD_SESJI” woła f_ezla_zaloguj('Błąd sesji')
  // Żądań ap_zla.* nie przejmuje serum2 (ser.handleSerum1AjaxRequest), więc
  // to zwykły XHR POST z uf_ajax — stąd podsłuch na XMLHttpRequest poniżej.
  //
  // Wnioski:
  //  1. Po zalogowaniu NIKT nie pobiera danych — robi to skrypt, od razu po
  //     odpowiedzi „OK” na ap_zla.zalogujzus. Dotąd czekał 8 s na „samodzielne
  //     dokończenie” przez Serum, którego nie ma; a liczył od zniknięcia okna
  //     PIN, które wcale nie oznacza zalogowania (uf_schowaj_div). Za wczesne
  //     ponowienie (28.09, 10:42) trafiało przed odpowiedź logowania →
  //     BLAD_SESJI → kolejne okno PIN.
  //  2. Przy otwarciu formularza z aktywną sesją Serum pobiera dane samo —
  //     własne wywołanie skryptu było dublem równoległych zapytań do ZUS,
  //     a przy wygasłej sesji mnożyło odpowiedzi BLAD_SESJI.
  //  3. Każde zapytanie eZLA w toku może jeszcze otworzyć NOWE okno PIN: po
  //     wysłaniu PIN-u pole znika, więc strażnik w f_ezla_zaloguj przepuszcza.
  //     PIN idzie więc, gdy nic z eZLA nie wisi — zamiast stałej pauzy
  //     (600 ms), która łapała to tylko statystycznie.
  //  4. Dane dotarły = odpowiedź pobierzDaneUbezpieczonego z KodBledu 0
  //     (tak samo sprawdza f_ezla_spr_odp), bez porównywania pól co tick.

  function podsluchEzlaXhr() {
    if (window.__serumEzlaXhr) return;
    window.__serumEzlaXhr = true;
    var proto = XMLHttpRequest.prototype;
    var open = proto.open;
    var send = proto.send;
    var RE = /(?:^|\/)(ap_zla(?:_zus)?\.\w+)/;
    function emit(d) {
      try {
        document.dispatchEvent(new CustomEvent('serum-ezla-xhr', { detail: JSON.stringify(d) }));
      } catch (e) {}
    }
    proto.open = function (method, url) {
      var m = RE.exec(String(url));
      this.__serumEzla = m ? m[1] : null;
      return open.apply(this, arguments);
    };
    proto.send = function () {
      var proc = this.__serumEzla;
      if (proc) {
        var xhr = this;
        var t0 = Date.now();
        emit({ faza: 'start', proc: proc });
        // loadend przychodzi po readystatechange, czyli już po callbacku Serum
        // (eval w uf_ajax) — okno PIN z fr_ezla_zaloguj jest wtedy w DOM.
        xhr.addEventListener('loadend', function () {
          var txt = '';
          var wynik;
          try { txt = xhr.responseText || ''; } catch (e) {}
          if (xhr.status !== 200) wynik = 'HTTP ' + xhr.status;
          else if (txt === 'OK' || txt === 'BLAD_SESJI') wynik = txt;
          else {
            var k = /<(?:\w+:)?KodBledu>\s*(-?\d+)/.exec(txt);
            wynik = k ? 'KodBledu ' + k[1] : 'inna odpowiedź';
          }
          emit({
            faza: 'koniec',
            proc: proc,
            ms: Date.now() - t0,
            wynik: wynik,
            tekst: proc === 'ap_zla.zalogujzus' && wynik !== 'OK' ? txt.slice(0, 160) : '',
          });
        });
      }
      return send.apply(this, arguments);
    };
  }

  wstrzyknijDoStrony(podsluchEzlaXhr);

  // Gdyby po zalogowaniu kolejne zapytania wciąż dostawały BLAD_SESJI, skrypt
  // nie kręci pętli PIN-ów: po tylu logowaniach z rzędu bez udanego pobrania
  // danych z ZUS okno PIN zostaje dla użytkownika.
  const PUE_LOGINY_Z_RZEDU_MAX = 2;
  // Górna granica czekania z PIN-em na zapytania eZLA w toku. Zwykła runda
  // BLAD_SESJI → okno PIN trwa ~0,3 s (log 28.09, 10:42); dłużej wiszą tylko
  // zapytania, na które ZUS nie odpowiada (16–19 s, logi 22.09 i 28.09) —
  // wtedy czekanie kosztuje więcej niż ewentualne drugie logowanie.
  const PUE_PIN_CZEKAJ_MAX_MS = 2000;

  const ezlaWToku = new Map(); // procedura → liczba żądań w toku
  let ezlaPodsluchDziala = false;
  let ezlaPodsluchMilczyLogged = false;
  let ezlaOknoPinLogged = null;
  let ezlaDaneZZus = false; // pobierzDaneUbezpieczonego z KodBledu 0 w bieżącym formularzu
  let ezlaPobierzPoZalogowaniu = false;
  let pueZalogowanoAt = 0;
  let pueLoginyZRzedu = 0;
  let puePinWyslanyDo = null; // jedna próba na jedno okno PIN
  let pueCzekaPole = null;
  let pueCzekaOd = 0;
  let pueCzekaTimer = null;
  let pueLimitLogged = null;

  function ezlaWTokuOpis() {
    let opis = '';
    for (const [proc, n] of ezlaWToku) {
      if (n > 0) opis += (opis ? ', ' : '') + proc + (n > 1 ? ' ×' + n : '');
    }
    return opis;
  }

  function ezlaPoOdpowiedzi(d) {
    const czas = ' (' + d.ms + ' ms)';
    switch (d.proc) {
      case 'ap_zla.form2':
        ezlaDaneZZus = false;
        ezlaPobierzPoZalogowaniu = false;
        pueLoginyZRzedu = 0;
        return;
      case 'ap_zla.sprawdz_sesje':
        dbg('eZLA: sesja PUE ' + (d.wynik === 'OK' ? 'aktywna — Serum samo pobiera dane z ZUS' : 'nieaktywna (' + d.wynik + ')') + czas);
        return;
      case 'ap_zla.zalogujzus_html': {
        const pin = document.getElementById('inp_ezla_logowanie_pin');
        if (pin) {
          // Kolejne odpowiedzi przy już otwartym oknie Serum pomija (strażnik
          // w fr_ezla_zaloguj) — w logu wystarczy pierwsza.
          if (pin !== ezlaOknoPinLogged) dbg('eZLA: okno PIN' + czas);
          ezlaOknoPinLogged = pin;
          return;
        }
        // Wg kodu Serum ta odpowiedź to zawsze okno PIN — jeśli go nie ma,
        // trzeba zobaczyć, co się pokazało zamiast niego.
        const okna = [...document.querySelectorAll('.przegladarka')].filter(isOverlayElementVisible);
        dbg('eZLA: po ap_zla.zalogujzus_html brak pola PIN — na wierzchu: „' +
          normLabel(okna[okna.length - 1]?.textContent).slice(0, 120) + '”' + czas);
        return;
      }
      case 'ap_zla.zalogujzus':
        if (d.wynik === 'OK') {
          pueZalogowanoAt = Date.now();
          ezlaPobierzPoZalogowaniu = true;
          dbg('eZLA: zalogowano do PUE' + czas);
        } else {
          pueAutoPinWstrzymany = true;
          dbg('eZLA: logowanie odrzucone — ' + d.wynik + ' „' + d.tekst + '”' + czas +
            '; auto-PIN wstrzymany do zapisania PIN-u z menu albo przeładowania strony');
        }
        return;
      case 'ap_zla_zus.pobierzDaneUbezpieczonego':
        if (d.wynik === 'KodBledu 0') {
          ezlaDaneZZus = true;
          pueLoginyZRzedu = 0;
        }
        dbg('eZLA: dane ubezpieczonego z ZUS — ' + d.wynik + czas);
        return;
    }
  }

  document.addEventListener('serum-ezla-xhr', (e) => {
    let d;
    try { d = JSON.parse(e.detail); } catch (_) { return; }
    ezlaPodsluchDziala = true;
    const n = ezlaWToku.get(d.proc) || 0;
    if (d.faza === 'start') {
      ezlaWToku.set(d.proc, n + 1);
      return;
    }
    ezlaWToku.set(d.proc, Math.max(0, n - 1));
    ezlaPoOdpowiedzi(d);
    // Poza zdarzeniem XHR — callback Serum ma się zakończyć, zanim ruszymy DOM.
    setTimeout(modEzlaPue, 0);
  });

  // Krzyżyk okna Serum — używany też przez modProceduryDodatkowe (słownik).
  function findPueCloseButton(root) {
    // Najpewniejszy sygnał — natywne klasy Serum dla krzyżyka. Dotąd ta
    // funkcja szukała WYŁĄCZNIE po tekście „×” (U+00D7) lub litery „x”, przez
    // co nie widziała ani wariantu „✕” (U+2715), ani krzyżyka rysowanego tłem
    // CSS (button.popup-close — element bez żadnego tekstu).
    const byClass = root.querySelector(
      'button.popup-close, a.popup-close, button.x-buttonClose, a.x-buttonClose, div.div_close'
    );
    if (isOverlayElementVisible(byClass)) return byClass;

    // Tekstowy krzyżyk — tani test treści PRZED sprawdzaniem widoczności
    // (to drugie wymusza przeliczenie układu strony).
    for (const el of root.querySelectorAll('a, span, div, button')) {
      const text = normLabel(el.textContent);
      if (text !== '×' && text !== '✕' && text !== '✖' && text.toLowerCase() !== 'x') continue;
      if (!isOverlayElementVisible(el)) continue;
      return el;
    }
    return null;
  }

  function submitPueLogin(pin, kod) {
    pin.value = kod;
    pin.dispatchEvent(new Event('input', { bubbles: true }));
    pin.dispatchEvent(new Event('change', { bubbles: true }));
    // Pole PIN bywa (po focusie) rozpoznawane przez przeglądarkę jako pole
    // logowania i dostaje własną podpowiedź zapisanych haseł — to natywny
    // dropdown przeglądarki (poza DOM-em strony), który nie znika sam po
    // zamknięciu okienka PUE. Realne odjęcie fokusu z pola zamyka tę
    // podpowiedź, zanim klikniemy Zaloguj.
    pin.blur();

    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (typeof uw.f_ezla_zaloguj2 === 'function') {
      try {
        uw.f_ezla_zaloguj2();
        dbg('eZLA: PIN wpisany, f_ezla_zaloguj2()');
        return;
      } catch (e) {
        dbg('eZLA: błąd f_ezla_zaloguj2(): ' + e);
      }
    }

    let panel = pin.parentElement;
    for (let depth = 0; depth < 12 && panel; depth++) {
      const btn = [...panel.querySelectorAll('button, input[type="button"], input[type="submit"], a')].find(
        (el) => normLabel(el.textContent || el.value) === 'Zaloguj' && isOverlayElementVisible(el)
      );
      if (btn) {
        dbg('eZLA: PIN wpisany, klik Zaloguj');
        btn.click();
        return;
      }
      panel = panel.parentElement;
    }
    dbg('eZLA: PIN wpisany, ale nie znaleziono sposobu zalogowania');
  }

  function pueSprobujPin() {
    const pin = document.getElementById('inp_ezla_logowanie_pin');
    if (!pin || pin === puePinWyslanyDo || pueAutoPinWstrzymany || !isOverlayElementVisible(pin)) return;

    if (!ezlaPodsluchDziala && !ezlaPodsluchMilczyLogged) {
      ezlaPodsluchMilczyLogged = true;
      dbg('eZLA: okno PIN, a podsłuch XHR nie zgłosił żadnego żądania — po zalogowaniu dane z ZUS trzeba będzie pobrać ręcznie');
    }

    if (pueLoginyZRzedu >= PUE_LOGINY_Z_RZEDU_MAX) {
      if (pueLimitLogged !== pin) {
        pueLimitLogged = pin;
        dbg('eZLA: ' + pueLoginyZRzedu + ' logowania z rzędu bez danych z ZUS — PIN zostawiam do wpisania ręcznie');
      }
      return;
    }

    const wToku = ezlaWTokuOpis();
    if (wToku) {
      if (pueCzekaPole !== pin) {
        pueCzekaPole = pin;
        pueCzekaOd = Date.now();
      }
      const zostalo = pueCzekaOd + PUE_PIN_CZEKAJ_MAX_MS - Date.now();
      if (zostalo > 0) {
        // Koniec każdego z tych żądań i tak wywoła nas ponownie — timer to
        // tylko górna granica czekania.
        clearTimeout(pueCzekaTimer);
        pueCzekaTimer = setTimeout(modEzlaPue, zostalo + 10);
        return;
      }
      dbg('eZLA: po ' + PUE_PIN_CZEKAJ_MAX_MS + ' ms wciąż w toku: ' + wToku + ' — wysyłam PIN mimo to');
    }
    clearTimeout(pueCzekaTimer);

    puePinWyslanyDo = pin;
    const kod = puePin();
    if (!kod) {
      dbg('eZLA: brak zapisanego PIN-u do PUE — wpisz ręcznie lub ustaw w menu');
      return;
    }
    pueLoginyZRzedu++;
    submitPueLogin(pin, kod);
  }

  function ezlaPobierzPoZalogowaniuJesliTrzeba() {
    if (!ezlaPobierzPoZalogowaniu) return;
    // Bez formularza w trybie bieżącym f_elza_pobierz_dane_z_zus() i tak nic
    // nie robi (f_ezla_czy_tryb_biez), a dane mogły już przyjść.
    if (ezlaDaneZZus || document.getElementById('hid_ezla_tryb')?.value !== 'B') {
      ezlaPobierzPoZalogowaniu = false;
      return;
    }
    // Coś z eZLA wciąż w toku (spóźnione zapytanie sprzed logowania, kolejne
    // okno PIN w drodze) albo trwa następna runda PIN-u — równoległe
    // pobranie to dokładnie ten dubel, który kończył się „Błędem sesji”.
    // Czekamy; koniec każdego żądania wywoła nas ponownie.
    if (ezlaWTokuOpis() || isOverlayElementVisible(document.getElementById('inp_ezla_logowanie_pin'))) return;

    ezlaPobierzPoZalogowaniu = false;
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (typeof uw.f_elza_pobierz_dane_z_zus !== 'function') {
      dbg('eZLA: brak funkcji f_elza_pobierz_dane_z_zus — nie pobieram');
      return;
    }
    uw.f_elza_pobierz_dane_z_zus();
    dbg('eZLA: wywołano f_elza_pobierz_dane_z_zus() ' + (Date.now() - pueZalogowanoAt) + ' ms po zalogowaniu');
  }

  // Wołane po każdej odpowiedzi eZLA oraz z uiTick() — w ticku to dwa tanie
  // sprawdzenia (getElementById i flaga), siatka na zmiany bez żądań XHR
  // (np. ręczne zamknięcie okna PIN).
  function modEzlaPue() {
    pueSprobujPin();
    ezlaPobierzPoZalogowaniuJesliTrzeba();
  }

  // --- ZLA: auto-PIN przy „Podpisz i wyślij do ZUS” ---

  let ezlaPodpisDone = false;

  function findEzlaPodpisPin() {
    // Strona potrafi zdublować ten wiersz (dwa nałożone okienka PIN w DOM) —
    // bierzemy pierwszy faktycznie widoczny.
    for (const el of wszystkieZId('inp_ezla_podpis_pin')) {
      if (isOverlayElementVisible(el)) return el;
    }
    return null;
  }

  function findEzlaPodpisButton(pin) {
    let panel = pin.parentElement;
    for (let depth = 0; depth < 12 && panel; depth++) {
      const btn = [...panel.querySelectorAll('a, button, input[type="button"], input[type="submit"]')].find(
        (el) => normLabel(el.textContent || el.value) === 'Podpisz i wyślij do ZUS' && isOverlayElementVisible(el)
      );
      if (btn) return btn;
      panel = panel.parentElement;
    }
    return null;
  }

  function modEzlaPodpis() {
    const pin = findEzlaPodpisPin();
    if (!pin) {
      ezlaPodpisDone = false;
      return;
    }
    if (ezlaPodpisDone) return;
    ezlaPodpisDone = true;

    const kod = puePin();
    if (!kod) {
      dbg('modEzlaPodpis: brak zapisanego PIN-u do PUE — wpisz ręcznie lub ustaw w menu');
      return;
    }
    pin.value = kod;
    pin.dispatchEvent(new Event('input', { bubbles: true }));
    pin.dispatchEvent(new Event('change', { bubbles: true }));
    // Jak przy logowaniu do PUE — realne odjęcie fokusu, żeby ewentualna
    // podpowiedź zapisanych haseł przeglądarki nie została na ekranie.
    pin.blur();

    const btn = findEzlaPodpisButton(pin);
    if (btn) {
      dbg('modEzlaPodpis: PIN wpisany, klik Podpisz i wyślij do ZUS');
      btn.click();
    } else {
      dbg('modEzlaPodpis: PIN wpisany, ale nie znaleziono przycisku Podpisz i wyślij do ZUS');
    }
  }

  // --- EZLA: OSTRZEŻENIE „Przerwa między zwolnieniami” — auto Wyślij ---

  // Scelowo NIE łapiemy każdego okna „OSTRZEŻENIE” — tylko ten konkretny
  // wariant (przerwa między zwolnieniami), zidentyfikowany po treści i po
  // linku z onclick="...f_ezla_nadajserienr(...)" (patrz inspektor: <a
  // id="a_akc" onclick="uf_schowaj_div();f_ezla_nadajserienr(...)">Wyślij</a>).
  // Inne, nieznane jeszcze warianty „OSTRZEŻENIE” mogą wymagać realnej
  // decyzji użytkownika, więc lepiej ich nie dotykać.
  // Kolejność: najpierw link, treść dopiero, gdy widoczny link istnieje.
  const EZLA_OSTRZEZENIE_TEXT = 'przerwa między zwolnieniami';
  let ezlaOstrzezenieClicked = false;

  // Kształt okna z kodu Serum (f_ezla_waliduj2, zrzut ~/Pobrane/
  // serum-ezla-zrodla.txt 19.10): uf_pokaz_div(zhtml,…,"T") wstawia do td.nopm
  //   <table id="tb_komunikat_div" class="form">…treść…</table>
  //   <table class="pas_naw">…<a class="a_akc" onclick="uf_schowaj_div();
  //     f_ezla_nadajserienr(id)">Wyślij</a><a …>Anuluj</a>…</table>
  // i to jedyne miejsce w źródłach z f_ezla_nadajserienr w onclick. Dlatego
  // szukamy przez getElementById('tb_komunikat_div') (≤0,2 µs; tak jak jQ('#…')
  // samego Serum — jedno takie okno) i dopiero w jego td. 3.153–3.154 miały
  // querySelectorAll('#tb_komunikat_div') — w trybie quirks Serum to pełny
  // przelot dokumentu (18–1280 µs, bench-quirks-listy.html). Dawniej
  // [onclick*=…] na całym dokumencie: bez indeksu, porównanie podciągu w każdym
  // atrybucie onclick strony — najdroższy moduł ticka w logach 03–09.11
  // (0,39 ms/tick; benchmark bench-selektory.html 90–680 µs → ≤1 µs).
  // Treść ostrzeżenia (bledy z ZUS) jest w #tb_komunikat_div — frazę
  // sprawdzamy tylko tam. Dawniej w tekście całego <body>: fraza z dowolnego
  // miejsca strony (także z <script>) puszczała Wyślij przy INNYM ostrzeżeniu
  // (test-ezla-podglad.html, krok 03, na 3.152).
  function findEzlaOstrzezenie() {
    const t = document.getElementById('tb_komunikat_div');
    const td = t?.parentElement;
    if (!td) return null;
    for (const el of td.querySelectorAll('a[onclick*="f_ezla_nadajserienr"]')) {
      if (normLabel(el.textContent) !== 'Wyślij') continue;
      if (!isOverlayElementVisible(el)) continue;
      return { btn: el, tresc: t };
    }
    return null;
  }

  function modEzlaOstrzezenieWyslij() {
    const okno = findEzlaOstrzezenie();
    if (!okno) {
      ezlaOstrzezenieClicked = false;
      return;
    }
    if (ezlaOstrzezenieClicked) return;
    ezlaOstrzezenieClicked = true;
    if (!(okno.tresc.textContent || '').toLowerCase().includes(EZLA_OSTRZEZENIE_TEXT)) {
      dbg('modEzlaOstrzezenieWyslij: okno z Wyślij bez frazy „' + EZLA_OSTRZEZENIE_TEXT + '” — nie klikam');
      return;
    }

    dbg('modEzlaOstrzezenieWyslij: klik Wyślij (OSTRZEŻENIE — przerwa między zwolnieniami)');
    okno.btn.click();
  }
  // --- POWÓD EDYCJI (auto „X” + Zapisz) ---

  const POWOD_EDYCJI_LABEL = 'Powód edycji';
  const POWOD_EDYCJI_VALUE = 'X';
  let powodEdycjiDone = false;

  // Potwierdzone inspektorem:
  //   <span id="powodEdycji" class="h3_tytul">POWÓD EDYCJI</span>
  //   <a class="a_akc" href="javascript:f_repo_powod_zapisz();">Zapisz</a>
  // Okna Serum tego typu to div.przegladarka z nagłówkiem span.h3_tytul o
  // stałym id — stąd zamiast szukania tytułu w tekście wszystkich
  // div/span/h1..td wystarczy getElementById i wspięcie się do kontenera okna.
  // Są DWA takie okna: #powodEdycji (dokumenty, f_repo_powod_zapisz) i
  // #powodEdycjiWizyty (zapis edytowanej wizyty, div#_uf_przegladarka2 —
  // zrzut serum-diag 28.10). To drugie łapała dawniej tylko ścieżka awaryjna
  // po tytule (długie ticki 42–47 ms przy „klik Zapisz” we wrześniowych
  // logach); usunięta w 3.119 → okno znów pytało o powód.
  const POWOD_EDYCJI_TITLE_IDS = ['powodEdycji', 'powodEdycjiWizyty'];
  let powodEdycjiBrakLog = '';

  function findPowodEdycjiTitle() {
    for (const id of POWOD_EDYCJI_TITLE_IDS) {
      const el = document.getElementById(id);
      if (el && isOverlayElementVisible(el)) return el;
    }
    return null;
  }

  function findPowodEdycjiRoot(titleEl) {
    return titleEl.closest('.przegladarka') || titleEl.closest('div, table, form, fieldset');
  }

  function findPowodEdycjiField(root) {
    const target = POWOD_EDYCJI_LABEL.toLowerCase();
    for (const node of root.querySelectorAll('label, span, td, th, legend')) {
      const label = normLabel(node.textContent).replace(/:$/, '').toLowerCase();
      if (label !== target) continue;

      if (node.htmlFor) {
        const linked = document.getElementById(node.htmlFor);
        if (isOverlayElementVisible(linked)) return linked;
      }

      const nested = node.parentElement?.querySelector('input, textarea');
      if (isOverlayElementVisible(nested)) return nested;

      let sibling = node.nextElementSibling;
      for (let i = 0; i < 4 && sibling; i++) {
        if (sibling.matches?.('input, textarea') && isOverlayElementVisible(sibling)) return sibling;
        const inNested = sibling.querySelector?.('input, textarea');
        if (isOverlayElementVisible(inNested)) return inNested;
        sibling = sibling.nextElementSibling;
      }
    }

    const candidates = [...root.querySelectorAll('input[type="text"], textarea')].filter(isOverlayElementVisible);
    return candidates.length === 1 ? candidates[0] : null;
  }

  function setPowodEdycjiValue(field, value) {
    const proto = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(field, value);
    else field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function findPowodEdycjiSaveButton(root) {
    // Dopasowanie po funkcji strony w href jest pewniejsze niż po samym
    // tekście „Zapisz” — takich przycisków bywa na stronie kilka.
    const byHref = root.querySelector('a[href*="f_repo_powod_zapisz"]');
    if (isOverlayElementVisible(byHref)) return byHref;

    for (const el of root.querySelectorAll('button, input[type="button"], input[type="submit"], a')) {
      if (normLabel(el.textContent || el.value) !== 'Zapisz') continue;
      if (!isOverlayElementVisible(el)) continue;
      return el;
    }
    return null;
  }

  function modPowodEdycji() {
    const titleEl = findPowodEdycjiTitle();
    if (!titleEl) {
      powodEdycjiDone = false;
      powodEdycjiBrakLog = '';
      return;
    }
    if (powodEdycjiDone) return;

    const root = findPowodEdycjiRoot(titleEl);
    if (!root) return;

    // Raz na otwarcie okna: czego zabrakło — żeby kolejna zmiana w Serum
    // była widoczna w logu, a nie dopiero jako „znowu pyta”.
    const brak = (co) => {
      if (powodEdycjiBrakLog === co) return;
      powodEdycjiBrakLog = co;
      dbg('modPowodEdycji: #' + titleEl.id + ' bez ' + co + ' w ' + root.tagName + '#' + (root.id || '?'));
    };

    const field = findPowodEdycjiField(root);
    if (!field) return brak('pola');

    if (normLabel(field.value) !== POWOD_EDYCJI_VALUE) {
      setPowodEdycjiValue(field, POWOD_EDYCJI_VALUE);
    }

    const btn = findPowodEdycjiSaveButton(root);
    if (!btn) return brak('przycisku Zapisz');

    powodEdycjiDone = true;
    dbg('modPowodEdycji: #' + titleEl.id + ' — klik Zapisz (' + btn.tagName +
      ' ' + (btn.getAttribute('href') || btn.getAttribute('onclick') || '').slice(0, 60) + ')');
    btn.click();
  }

  // --- „Roboczy” zostawia wizytę otwartą (3.164) ---
  // Kod Serum (wiz-zapisz-diag 30.11.2026, serum-struktura kod-serum/wizyta-zapis-2026-11-30.txt):
  //   <a id="wiz_p_zapisz_i_roboczy" onclick="f_wiz_kliknij_zapisz_i_roboczy()">Roboczy</a>
  //   f_wiz_kliknij_zapisz_i_roboczy(): disable-click na Roboczy i Zamknij,
  //     let zamknij = "T"; f_wiz_zapisz_robocze(zamknij,'N','N','P_ROBOCZY');
  //   → wiz_zapisz("nic","N","T",zamknij,…) → wiz_zapisz_powrot: najpierw
  //     f_wiz_odblokuj_zapis(), w case "nic": if (zamknij=="T") { uf_schowaj_div(); … }
  // 18–19.11 „Roboczy” okna nie zamykał, 30.11 już tak — zmiana w Serum.
  // Ta sama droga z zamknij="N" to zapis roboczy, którego Serum używa samo
  // (zapis przed podpisem f_wiz_zapisz_robocze("N","T"), zapis automatyczny):
  // okno zostaje, przyciski odblokowuje wiz_zapisz_powrot. Jedyna inna różnica
  // (wiz_zapisz_powrot): przy "T" świadczenie POZ zapisuje się w pełni
  // (wizyty_f_zapisz_swiadczenie), przy "N" roboczo i tylko gdy go jeszcze nie
  // ma — pełny zapis robi i tak „Zamknij” (robocze="N").
  // Podmieniamy funkcję przycisku tylko, gdy jej kod jest TYM znanym — inna
  // wersja Serum (np. poprawiona) zostaje nietknięta, a log o tym mówi.
  // Podmiana w capture kliknięcia, zanim zadziała onclick przycisku; bez
  // stopPropagation, więc klik dalej chowa dymki Serum jak każdy inny.
  function roboczyStronie() {
    if (window.__serumUiRoboczy) return;
    window.__serumUiRoboczy = true;
    var ZNANY = /let\s+zamknij\s*=\s*"T"\s*;\s*f_wiz_zapisz_robocze\(\s*zamknij\s*,\s*'N'\s*,\s*'N'\s*,\s*'P_ROBOCZY'\s*\)/;
    var zglos = function (co) {
      try { document.dispatchEvent(new CustomEvent('serum-roboczy', { detail: co })); } catch (e) {}
    };
    var odrzucona = null;
    function roboczyBezZamykania() {
      var jq = window.jQ;
      jq('#wiz_p_zapisz_i_roboczy').addClass('disable-click');
      jq('#wiz_p_zapisz_i_zamknij').addClass('disable-click');
      var p = window.f_wiz_zapisz_robocze('N', 'N', 'N', 'P_ROBOCZY');
      if (p && typeof p.then === 'function') p.then(function (r) { zglos('wynik:' + r); });
    }
    document.addEventListener('click', function (e) {
      if (!e.target || e.target.id !== 'wiz_p_zapisz_i_roboczy') return;
      var f = window.f_wiz_kliknij_zapisz_i_roboczy;
      if (f === roboczyBezZamykania || f === odrzucona) return;
      if (typeof f !== 'function' || typeof window.f_wiz_zapisz_robocze !== 'function' || !window.jQ) {
        zglos('brak funkcji Serum (f_wiz_kliknij_zapisz_i_roboczy / f_wiz_zapisz_robocze / jQ) — bez zmian');
        return;
      }
      var kod = String(f);
      if (!ZNANY.test(kod)) {
        odrzucona = f;
        zglos('inna wersja f_wiz_kliknij_zapisz_i_roboczy niż znana z 30.11 — działa kod Serum: ' +
          kod.replace(/\s+/g, ' ').slice(0, 300));
        return;
      }
      window.f_wiz_kliknij_zapisz_i_roboczy = roboczyBezZamykania;
      zglos('podmieniono f_wiz_kliknij_zapisz_i_roboczy: zamknij "T" → "N" (okno zostaje)');
    }, true);
  }

  wstrzyknijDoStrony(roboczyStronie);

  document.addEventListener('serum-roboczy', (e) => {
    const co = String(e.detail || '');
    if (!co.startsWith('wynik:')) { dbg('modRoboczy: ' + co); return; }
    const wynik = co.slice(6);
    dbg('modRoboczy: zapis roboczy bez zamykania okna — ' + wynik);
    if (wynik !== 'OK') return; // błąd zapisu Serum pokazuje samo (alert)
    const btn = document.getElementById('wiz_p_zapisz_i_roboczy');
    showToast('Zapisano roboczo', btn ? { anchorRect: btn.getBoundingClientRect(), durationMs: 2500 } : { durationMs: 2500 });
  });

  // --- TOAST (współdzielony: „Wysłano SMS”, „Wklejono wyniki”...) ---

  let toastTimer = null;

  function showToast(message, options) {
    const opts = options || {};
    clearTimeout(toastTimer);
    document.getElementById('serum-ui-toast')?.remove();

    const toast = document.createElement('div');
    toast.id = 'serum-ui-toast';
    toast.textContent = message;

    const small = !!opts.anchorRect;
    Object.assign(toast.style, {
      position: 'fixed',
      zIndex: '2147483647',
      padding: small ? '4px 9px' : '12px 20px',
      background: opts.tlo || '#2e7d32',
      color: opts.kolor || '#fff',
      borderRadius: small ? '5px' : '8px',
      boxShadow: '0 4px 14px rgba(0,0,0,.35)',
      font: small ? '600 11px/1.3 system-ui, -apple-system, sans-serif' : '600 14px/1.4 system-ui, -apple-system, sans-serif',
      pointerEvents: 'none',
      opacity: '0',
      transition: 'opacity .2s ease',
    });

    if (opts.anchorRect) {
      const r = opts.anchorRect;
      toast.style.left = Math.round(r.left) + 'px';
      toast.style.top = Math.round(r.bottom + 4) + 'px';
    } else {
      toast.style.right = '24px';
      toast.style.bottom = '24px';
    }

    document.body.appendChild(toast);
    requestAnimationFrame(() => { toast.style.opacity = '1'; });

    const duration = opts.durationMs ?? 10_000;
    toastTimer = setTimeout(() => {
      toast.style.opacity = '0';
      // Nowy dymek w tych 200 ms usuwa ten wcześniej, a remove() na odłączonym
      // elemencie to w Serum wyjątek (Prototype.js podmienia Element#remove na
      // parentNode.removeChild — test-lab-wklej-tlo.html, 3.196).
      setTimeout(() => { if (toast.isConnected) toast.remove(); }, 200);
    }, duration);
  }

  // --- PODPIS ELEKTRONICZNY (CDA): PIN + „Zapamiętaj” → klik „Podpisz” ---

  // Potwierdzone inspektorem w panelu „PODPIS ELEKTRONICZNY”:
  //   <input id="inp_cda_pin" class="cda_podpis naprawione" type="password" …>
  //   <input id="chkb_cda_pin_zap" type="checkbox">  + <label for="chkb_cda_pin_zap">Zapamiętaj</label>
  //   <a class="a_akc cda_podpis" onclick="f_cda_podpis(…)">Podpisz</a>
  //   <a class="a_akc" onclick="f_cda_zamknij(…)">Zamknij</a>
  // Kod Serum (funkcje strony zrzucone z konsoli 30.10.2026):
  //   f_cda_podpis()      → czyta tylko jQ("#inp_cda_pin").val() i
  //                         jQ("#chkb_cda_pin_zap").is(":checked") (→ [[606]]T,
  //                         PIN zapamiętuje serwer) i woła uf_ajax("ap_cda.podpis")
  //   fr_cda_podpis(rTxt) → „OK”: alert „Dokument został podpisany.” (zamyka go
  //                         dialogiStrony) + uf_schowaj_div(); inaczej alert(rTxt)
  //                         i panel zostaje otwarty
  // Po pierwszym podpisie z „Zapamiętaj” Serum samo podaje w kolejnych panelach
  // wypełnione pole i zaznaczony checkbox. Do tego czasu (pierwszy podpis po
  // zalogowaniu) PIN i „Zapamiętaj” ustawia skrypt — ten sam PIN co do e-recept.
  // Logi 08–28.09.2026: 184 z 184 automatycznych podpisów poszło tą ścieżką
  // (panel w logu bez tytułu = panel z a.cda_podpis). Dawna heurystyka —
  // tytuł w tekście całego <body> i ramek iframe, przyciski „Podpisz” szukane
  // po tekście wśród wszystkich div/span/td, osobne obserwatory mutacji na
  // ramkach — nie zadziałała ani razu, a kosztowała ~2,8 ms na tick
  // (dawne moduły podpisRun + podpisAttachAll, log 28.09).
  let clickedPodpis = false;

  function isPodpisVisible(el) {
    if (!el?.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    return el.offsetParent !== null || style.position === 'fixed';
  }

  function fieldHasValue(input) {
    if (!input) return false;
    if ((input.value || '').length > 0) return true;
    try {
      if (input.matches(':-webkit-autofill')) return true;
    } catch (_) {}
    const attr = input.getAttribute('value');
    return !!(attr && attr.length > 0);
  }

  // Wynik podpisu: uf_ajax przekazuje callback jako tekst
  // („fr_cda_podpis(rTxt, …)”) do eval albo ser.ufAjaxCallback, więc podmiana
  // globalnej funkcji łapie odpowiedź bez względu na to, czy żądanie poszło
  // zwykłym XHR, czy przez serum2. fr_cda_podpis_cykliczne to ten sam wynik
  // przy podpisie kilku dokumentów naraz (f_cda_podpis_wiele, to samo pole PIN).
  // Owijane przy każdym kliknięciu „Podpisz” — gdyby Serum zdefiniowało funkcję
  // od nowa, owinięcie wraca.
  function podsluchCdaPodpis() {
    var nazwy = ['fr_cda_podpis', 'fr_cda_podpis_cykliczne'];
    for (var i = 0; i < nazwy.length; i++) {
      var orig = window[nazwy[i]];
      if (typeof orig !== 'function' || orig.__serumUi) continue;
      var owinieta = (function (orig) {
        return function (rTxt) {
          try { document.dispatchEvent(new CustomEvent('serum-cda-podpis', { detail: String(rTxt) })); } catch (e) {}
          return orig.apply(this, arguments);
        };
      })(orig);
      owinieta.__serumUi = true;
      window[nazwy[i]] = owinieta;
    }
  }

  let cdaPinWpisanyDo = null; // pole, do którego PIN wpisał skrypt
  let cdaAutoPinWToku = false; // wysłany podpis z PIN-em od skryptu czeka na wynik

  document.addEventListener('serum-cda-podpis', (e) => {
    const rTxt = String(e.detail);
    const autoPin = cdaAutoPinWToku;
    cdaAutoPinWToku = false;
    if (rTxt === 'OK') {
      if (autoPin) dbg('modPodpisElektroniczny: podpisano z PIN-em od skryptu, Serum zapamiętało PIN');
      return;
    }
    if (autoPin) cdaAutoPinWstrzymany = true;
    dbg('modPodpisElektroniczny: podpis odrzucony „' + rTxt.slice(0, 160) + '”' +
      (autoPin ? '; auto-PIN wstrzymany do zapisania PIN-u z menu albo przeładowania strony' : ''));
  });

  function modPodpisElektroniczny() {
    const pin = document.getElementById('inp_cda_pin');
    if (!pin) {
      clickedPodpis = false;
      return;
    }
    if (clickedPodpis || !isPodpisVisible(pin)) return;
    const zap = document.getElementById('chkb_cda_pin_zap');
    if (zap && !cdaAutoPinWstrzymany && wpiszPodpisPin(pin, 'modPodpisElektroniczny')) {
      zap.checked = true;
      cdaPinWpisanyDo = pin;
    }
    if (!fieldHasValue(pin) || !zap?.checked) return;

    // Klasa cda_podpis odróżnia „Podpisz” od sąsiedniego „Zamknij”
    // (oba mają klasę a_akc i identyczny wygląd).
    const signBtn = [...document.querySelectorAll('a.cda_podpis, a[onclick*="f_cda_podpis"]')].find(isPodpisVisible);
    if (!signBtn) return;

    clickedPodpis = true;
    cdaAutoPinWToku = pin === cdaPinWpisanyDo;
    wstrzyknijDoStrony(podsluchCdaPodpis);
    const panel = signBtn.closest('table, form, div') || signBtn.parentElement;
    dbg('modPodpisElektroniczny: klik Podpisz' + (cdaAutoPinWToku ? ' (PIN od skryptu)' : '') +
      ', panel="' + normLabel(panel?.textContent).slice(0, 80) + '"');
    try { signBtn.focus?.(); } catch (_) {}
    signBtn.click();
  }
  // --- LUX MED / MEDICOVER ---

  // Ubezpieczyciele/abonamenty, przy których świadczenia NIE zapisujemy do NFZ.
  // „Compensa” po rdzeniu (\bcompens) — łapie odmiany: Compensy, Compensie,
  // Compensą. Polska „kompensacja” pisze się przez k, więc nie koliduje.
  const TRIGGER_RES = [/lux\s*[- ]?\s*med|luxmed/i, /enel\s*[- ]?\s*med|enelmed/i, /\bpzu\b/i, /\bprywatna\b/i, /medicover/i, /200\s*zł/i, /polmed/i, /\bcompens/i, /[śs]wiat\s*zdrowia/i];
  const luxCache = { uwagi: null, checkbox: null };
  let luxDone = false;

  // Potwierdzone inspektorem w panelu „Edycja wizyty”:
  //   <input id="wize_uwagi_term_w" class="t_bord disabled_reczny" name="wize"
  //          type="text" readonly …>            (Uwagi z Terminarza)
  //   <input id="chk_zapisz_poz" type="checkbox" checked="checked">
  //                                              (Czy zapisać świadczenie)
  // Dawne ścieżki awaryjne (przemiatanie wszystkich label/th/td/span/legend
  // po tekście etykiety) i bramka po tekście całego <body> („uwagi z
  // terminarza” + „czy zapisać świadczenie”) — usunięte: obie etykiety stoją
  // przy tych właśnie polach, więc pola istnieją dokładnie wtedy, gdy panel.
  function findUwagiZTerminarza() {
    return document.getElementById('wize_uwagi_term_w');
  }

  function findZapiszSwiadczenieCheckbox() {
    const cb = document.getElementById('chk_zapisz_poz');
    return cb?.type === 'checkbox' ? cb : null;
  }

  function panelWizytyOtwarty() {
    return !!findUwagiZTerminarza() && !!document.getElementById('chk_zapisz_poz');
  }

  function modLuxMed() {
    if (!panelWizytyOtwarty()) {
      // Panel „Edycja wizyty” zamknięty (albo jeszcze niewidoczny) — reset, żeby
      // przy następnej wizycie (ten sam pacjent lub inny — strona nie przeładowuje
      // się między wizytami) automatyzacja zadziałała od nowa. Bez tego luxDone
      // zostawało „true” raz na całą sesję przeglądarki (ten sam bug co dawniej
      // icd9AutoDone) i „pzu” w kolejnych uwagach było już ignorowane.
      luxDone = false;
      luxCache.uwagi = null;
      luxCache.checkbox = null;
      return;
    }
    if (luxDone) return;

    if (!luxCache.uwagi?.isConnected) luxCache.uwagi = findUwagiZTerminarza();
    const uwagi = luxCache.uwagi;
    if (!uwagi) return;

    const text = uwagi.value ?? uwagi.textContent ?? '';
    if (!TRIGGER_RES.some((re) => re.test(text))) return;

    if (!luxCache.checkbox?.isConnected) luxCache.checkbox = findZapiszSwiadczenieCheckbox();
    const cb = luxCache.checkbox;
    if (!cb?.checked) return;

    cb.checked = false;
    dbg('modLuxMed: odznaczono „Czy zapisać świadczenie”');
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    cb.dispatchEvent(new Event('input', { bubbles: true }));
    luxDone = true;
  }

  // --- ICD-9: auto-wpisanie kodu na podstawie „Uwagi z terminarza” ---

  const ICD9_CODE_OSOBA = '89.00';
  const ICD9_CODE_TELE = '89.0099';
  const ICD9_TRIGGER_TELE = [/tele/i, /teleporada/i, /rec/i];
  const ICD9_TRIGGER_OSOBA = [/osob/i, /wizyta/i, /polmed/i];
  // Logi 08–17.09.2026: 49 wyzwoleń wyszukiwania, 41 × „rezygnuję po 5000ms”,
  // 0 × udany wybór. Wyszukiwanie to zapytanie AJAX do Serum — przy wolnym
  // serwerze 5 s nie wystarcza, a dawny kod po jednym niepowodzeniu oznaczał
  // wizytę jako załatwioną i nigdy nie próbował ponownie. Teraz: dłuższy
  // limit na próbę, kilka prób (ponowne wywołanie wyszukiwania), a rezygnacja
  // dopiero po wszystkich — z opisem stanu listy podpowiedzi, żeby następny
  // log mówił DLACZEGO (lista pusta? ukryta? inny format wierszy?).
  const ICD9_PENDING_TIMEOUT_MS = 8000;
  const ICD9_MAX_PROB = 3;
  // Gdy moduł był wyciszony (okno recept), zegar próby liczy się od wznowienia
  // (patrz uiTick) — inaczej po powrocie z recept od razu wpadalibyśmy
  // w „minęło 8 s — rezygnuję”.

  let icd9AutoDone = false;
  let icd9AutoPending = null;
  let icd9AutoPendingSince = 0;
  let icd9AutoProba = 0;

  function opiszListePodpowiedziIcd9(input) {
    const { tabele, kontenery } = icd9ElementyListy();
    const table = tabele.find((t) => (t.innerHTML || '').trim() !== '') || tabele[0];
    if (!table) return 'tabela podpowiedzi: BRAK w DOM (kontenerów: ' + kontenery.length + ')';
    const tds = [...table.querySelectorAll('td')];
    const probki = tds.slice(0, 3).map((td) => '„' + normLabel(td.textContent).slice(0, 40) + '”').join(', ');
    return 'tabela podpowiedzi: display=' + (table.style.display || '(puste)') +
      ' widoczna=' + isOverlayElementVisible(table) +
      ' html=' + (table.innerHTML || '').length + 'zn.' +
      ' td=' + tds.length + (tds.length ? ' [' + probki + (tds.length > 3 ? ', …' : '') + ']' : '') +
      ' | pole=„' + (input?.value || '') + '”' +
      ' | aktywny=' + (document.activeElement?.tagName || '?') +
      (document.activeElement?.id ? '#' + document.activeElement.id : '');
  }
  const icd9Cache = { uwagi: null };

  function determineIcd9Target(text) {
    // „tele”/„rec” sprawdzamy pierwsze — „wizyta” jest na tyle ogólne, że może
    // wystąpić też w uwagach o teleporadzie/recepcie.
    if (ICD9_TRIGGER_TELE.some((re) => re.test(text))) return ICD9_CODE_TELE;
    if (ICD9_TRIGGER_OSOBA.some((re) => re.test(text))) return ICD9_CODE_OSOBA;
    return null;
  }

  // Wizyta receptowa bywa rozpoznawalna nie po uwagach z terminarza, tylko po
  // szablonowym zdaniu w pierwszej linijce pola WYWIAD. Wymagamy pełnej frazy
  // z „pisemny wniosek…”, żeby ręczne „Pacjent prosi o leki przeciwbólowe”
  // nie wyzwoliło kodu przypadkiem.
  const ICD9_WYWIAD_WNIOSEK_RE = /^pacjent prosi o leki.*pisemny wniosek o wypisanie recept/i;

  function wywiadMaWniosekOLeki() {
    // Pole WYWIAD po id (jak w modWywiadFokusStart) — dawniej przelot po
    // wszystkich textarea strony na każdym ticku, dopóki uwagi nie dawały kodu.
    const ta = document.getElementById('wizb_wywiad_w');
    if (!ta?.value || !isOverlayElementVisible(ta)) return false;
    return ICD9_WYWIAD_WNIOSEK_RE.test(ta.value.split('\n', 1)[0].trim());
  }

  function icd9AlreadyAdded(code) {
    return [...document.querySelectorAll('td[name="icd9_kod"]')].some((td) => normLabel(td.textContent) === code);
  }

  function findIcd9SearchInput() {
    const el = document.getElementById('inp_uni_icd9_szybkie_t');
    return isOverlayElementVisible(el) ? el : null;
  }

  function findIcd9SuggestionRow(code) {
    for (const table of icd9ElementyListy().tabele) {
      for (const td of table.querySelectorAll('td')) {
        const label = normLabel((td.textContent || '').split(' - ')[0]);
        if (label === code) return td;
      }
    }
    return null;
  }

  function pressEnter(el) {
    const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keypress', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  // Wyrażenie wyszukiwania podpowiedzi wyciągane z atrybutu onkeydown pola
  // (inspektor 18.09.2026):
  //   onkeydown="f_klawisz(event,'inp_uni_icd9_szybkie',
  //              'f_uni_icd9_wyszukaj_…(jQ(\'#inp_uni_icd9_szybkie_t\').val(),g_data_od,g_data_do)')"
  // Trzeci argument f_klawisz to kod JS, który strona sama wykonuje po
  // naciśnięciu klawisza — i to ON tworzy listę podpowiedzi. Bierzemy go
  // dosłownie z atrybutu, więc nie zależymy od nazwy funkcji ani parametrów.
  function wyrazeniePodpowiedziIcd9(input) {
    const attr = input?.getAttribute?.('onkeydown') || '';
    // Trzeci argument bywa w apostrofach ALBO w cudzysłowie — log z 18.09.2026:
    //   f_klawisz(event,'inp_uni_icd9_szybkie',"f_uni_icd9_wyszukaj_kody(jQ('#…_t').val(),g_data_od,g_data_do)")
    const m = attr.match(/f_klawisz\(\s*event\s*,\s*'[^']*'\s*,\s*(['"])(.*)\1\s*\)\s*;?\s*$/);
    if (!m) return null;
    return m[2].replace(/\\(['"])/g, '$1');
  }

  let icd9WyrazenieLogged = false;

  function triggerIcd9Search(code, input) {
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

    // Ścieżka 1 (od 3.103.0): dokładnie to, co robi klawisz użytkownika.
    // Do 18.09.2026 wołaliśmy funkcję z onblur (f_uni_icd9_wyszukaj_kody z
    // parametrami '0','pole_icd9') — ta ma inne zadanie i NIGDY nie tworzy
    // tabeli podpowiedzi; stąd 0 udanych wyborów i „tabela: BRAK w DOM” w
    // każdej próbie (logi 08–18.09).
    const wyrazenie = wyrazeniePodpowiedziIcd9(input);
    if (wyrazenie) {
      try {
        // Jak mysz + fokus użytkownika: inicjalizacja widżetu i pokazanie
        // kontenera listy (onmouseover/onfocus pola).
        try { if (typeof uw.f_podpowiadanie_init === 'function') uw.f_podpowiadanie_init(); } catch (_) {}
        jakoAutomatIcd9(() => {
          input.focus({ preventScroll: true });
          input.value = code;
          uw.eval(wyrazenie);
        });
        if (!icd9WyrazenieLogged) {
          icd9WyrazenieLogged = true;
          dbg('modIcd9Auto: wyszukiwanie podpowiedzi wyrażeniem z onkeydown: ' + wyrazenie.slice(0, 120));
        } else {
          dbg('modIcd9Auto: wyzwolono wyszukiwanie podpowiedzi (ścieżka klawisza) dla ' + code);
        }
        return true;
      } catch (e) {
        dbg('modIcd9Auto: błąd wyrażenia z onkeydown: ' + (e?.message || e) + ' — próbuję ścieżki onblur');
      }
    } else {
      dbg('modIcd9Auto: nie znalazłem wyrażenia f_klawisz w onkeydown pola (atrybut: „' +
        (input?.getAttribute?.('onkeydown') || '').slice(0, 100) + '”) — ścieżka onblur');
    }

    // Ścieżka 2 (dawna): funkcja z onblur, wprost, z pominięciem jej warunku
    // (jQ(...).length==0 bywa fałszywe po śmieciach z poprzedniego szukania).
    if (typeof uw.f_uni_icd9_wyszukaj_kody !== 'function') return false;
    try {
      uw.f_uni_icd9_wyszukaj_kody(code, '' + uw.g_data_od + '', '' + uw.g_data_do + '', '0', 'pole_icd9');
      dbg('modIcd9Auto: wywołano f_uni_icd9_wyszukaj_kody(' + code + ')');
      return true;
    } catch (e) {
      dbg('modIcd9Auto: błąd wywołania f_uni_icd9_wyszukaj_kody: ' + e);
      return false;
    }
  }


  // Po wyborze kodu lista podpowiedzi zostaje rozwinięta. Strona sama chowa
  // ją przez opróżnienie listy (onblur sprawdza, czy w DOM nie zostały
  // elementy podpowiedzi), więc robimy to samo: usuwamy zawartość i chowamy
  // tabelę. Przed kolejnym wyszukiwaniem modIcd9Auto odsłania ją z powrotem.
  // Zwraca true, jeśli faktycznie było co chować.
  // Kiedy lekarz ostatnio SAM używał pola ICD-9 (klawisz/wpis/fokus) i kiedy
  // MY ostatnio zakończyliśmy automat (wybór albo rezygnacja). Chowanie listy
  // jest uzasadnione tylko krótko po NASZEJ akcji; po ręcznym użyciu pola
  // lista należy do lekarza. Zrzut z 18.09.2026: po rezygnacji automatu
  // gałąź „załatwione” chowała listę na każdym ticku i kasowała ręczne
  // podpowiedzi 400 ms po ich pojawieniu się — lekarz widział pusty,
  // niebieski prostokąt.
  let icd9ReczneUzycieAt = 0;
  let icd9AutomatZakonczonyAt = 0;
  const ICD9_CHOWAJ_PO_AUTOMACIE_MS = 10_000;
  const ICD9_RECZNE_CHRONI_MS = 120_000;
  let icd9PoleNasluchiwane = null;

  let icd9FokusZAutomatu = false;

  // KAŻDE nasze syntetyczne zdarzenie na polu ICD-9 (focus, input, Enter,
  // blur) musi iść przez tę otoczkę — inaczej pilnujRecznegoUzyciaIcd9 bierze
  // je za ręczną pracę lekarza i blokuje chowanie listy na 2 minuty. Tak
  // właśnie było 18.09.2026 (log 12:28): „schowano listę” w logu, lista na
  // ekranie, a linii „chowam listę — kontenerów…” brak, bo
  // wolnoChowacListeIcd9() odrzucało każde wywołanie.
  function jakoAutomatIcd9(fn) {
    const poprzedni = icd9FokusZAutomatu;
    icd9FokusZAutomatu = true;
    try { return fn(); } finally { icd9FokusZAutomatu = poprzedni; }
  }

  function pilnujRecznegoUzyciaIcd9(input) {
    if (!input || icd9PoleNasluchiwane === input) return;
    icd9PoleNasluchiwane = input;
    // Zdarzenia wywołane NASZYM input.focus()/value= (triggerIcd9Search) nie
    // są ręcznym użyciem — inaczej automat sam blokowałby sobie sprzątanie
    // listy po wyborze kodu.
    const odnotuj = () => { if (!icd9FokusZAutomatu) icd9ReczneUzycieAt = Date.now(); };
    for (const typ of ['keydown', 'input', 'focus', 'click']) input.addEventListener(typ, odnotuj, true);
  }

  function wolnoChowacListeIcd9() {
    const teraz = Date.now();
    if (teraz - icd9ReczneUzycieAt < ICD9_RECZNE_CHRONI_MS) return false;
    if (teraz - icd9AutomatZakonczonyAt > ICD9_CHOWAJ_PO_AUTOMACIE_MS) return false;
    return true;
  }

  // Serum zostawia w DOM stare kopie elementów z tym samym id (potwierdzone
  // przy PODGLĄDZIE WYNIKÓW i polu PIN); getElementById zwraca PIERWSZĄ —
  // niekoniecznie tę widoczną. Log 18.09.2026 10:28: trzy wizyty z rzędu
  // „schowano listę”, a lista wciąż na ekranie. Dlatego wszystkie kopie.
  function icd9ElementyListy() {
    return {
      tabele: wszystkieZId('inp_uni_icd9_szybkie_tabela'),
      kontenery: wszystkieZId('inp_uni_icd9_szybkie_div'),
    };
  }

  let icd9OpisChowaniaLogged = 0;

  function hideIcd9SuggestionList() {
    // Dwa elementy (inspektor 18.09.2026):
    //   div#inp_uni_icd9_szybkie_div    — KONTENER (pozycjonowany, z listą
    //                                     domyślnych kodów; pokazuje go
    //                                     f_pokaz_jak_niepokazane z onfocus pola)
    //     table#inp_uni_icd9_szybkie_tabela — wyniki wyszukiwania (powstaje
    //                                     dopiero po odpowiedzi słownika)
    // Kolejność: istnienie (O(1)) i okno czasowe (sama arytmetyka) PRZED
    // zebraniem kopii — ta funkcja leci na każdym ticku przy otwartym panelu
    // wizyty, a w 99% przypadków odpada już na czasie.
    if (!document.getElementById('inp_uni_icd9_szybkie_tabela') &&
        !document.getElementById('inp_uni_icd9_szybkie_div')) return false;
    if (!wolnoChowacListeIcd9()) {
      if (icd9OpisChowaniaLogged !== icd9AutomatZakonczonyAt && Date.now() - icd9AutomatZakonczonyAt <= ICD9_CHOWAJ_PO_AUTOMACIE_MS) {
        icd9OpisChowaniaLogged = icd9AutomatZakonczonyAt;
        dbg('modIcd9Auto: NIE chowam listy — pole ICD-9 użyte ręcznie ' + ((Date.now() - icd9ReczneUzycieAt) / 1000).toFixed(1) + 's temu');
      }
      return false;
    }
    // Nie zamykamy listy „pod palcami”, jeśli użytkownik właśnie sam korzysta
    // z pola wyszukiwania ICD-9.
    // Uwaga na null === null: gdy pola wyszukiwania nie ma (findIcd9SearchInput
    // zwraca null), a activeElement też jest null, dawny warunek wychodził
    // „bo użytkownik pisze” — mimo że nie było czym pisać.
    const poleIcd9 = findIcd9SearchInput();
    if (poleIcd9 && document.activeElement === poleIcd9) return false;

    const { tabele, kontenery } = icd9ElementyListy();

    let wasOpen = false;
    const widoczneKontenery = kontenery.filter((k) => k.style.display !== 'none' && isOverlayElementVisible(k));
    const widoczneTabele = tabele.filter((t) => t.style.display !== 'none' && (t.innerHTML || '').trim() !== '');
    if (widoczneKontenery.length || widoczneTabele.length) wasOpen = true;

    // Raz na zakończenie automatu: ile kopii, ile widocznych — dowód do logu.
    if (icd9OpisChowaniaLogged !== icd9AutomatZakonczonyAt) {
      icd9OpisChowaniaLogged = icd9AutomatZakonczonyAt;
      dbg('modIcd9Auto: chowam listę — kontenerów ' + kontenery.length + ' (widocznych ' + widoczneKontenery.length +
        '), tabel ' + tabele.length + ' (z treścią ' + widoczneTabele.length + ')' +
        (kontenery.length ? ' | kontener[0] display=' + (kontenery[0].style.display || '(puste)') +
          ' pozycja=' + kontenery[0].style.left + ',' + kontenery[0].style.top +
          ' rodzic=' + (kontenery[0].parentElement?.tagName || '?') + (kontenery[0].parentElement?.id ? '#' + kontenery[0].parentElement.id : '') : ''));
    }

    // Serum steruje kontenerem przez inline display:block/none (patrz style
    // w inspektorze), więc display:none to dokładnie jego własny sposób chowania.
    // KLUCZOWE dla wydajności: ta funkcja jest wołana na KAŻDYM ticku w oknie
    // po automacie. Piszemy TYLKO, gdy jest co zmienić — każdy zapis to
    // mutacja, którą łapie nasz własny obserwator (dawniej pętla co 400 ms).
    for (const k of kontenery) setStyleIfChanged(k, 'display', 'none');
    for (const t of tabele) {
      if ((t.innerHTML || '').trim() !== '') t.innerHTML = '';
      setStyleIfChanged(t, 'display', 'none');
    }
    return wasOpen;
  }


  // Lista podpowiedzi bywa dorysowana przez stronę Z OPÓŹNIENIEM — czasem już
  // po tym, jak modIcd9Auto zdążył zrezygnować z czekania. Jednorazowe
  // schowanie by tego nie złapało, stąd kilka krótkich, wygasających dogrywek.
  const icd9HideRetryTimers = [];

  function clearIcd9HideRetries() {
    while (icd9HideRetryTimers.length) clearTimeout(icd9HideRetryTimers.pop());
  }

  function hideIcd9SuggestionListWithRetries() {
    hideIcd9SuggestionList();
    clearIcd9HideRetries();
    for (const delay of [300, 800, 1500, 3000]) {
      icd9HideRetryTimers.push(
        setTimeout(() => {
          if (hideIcd9SuggestionList()) {
            dbg('modIcd9Auto: schowano spóźnioną listę podpowiedzi (dogrywka +' + delay + 'ms)');
          }
        }, delay)
      );
    }
  }

  function finishIcd9Selection() {
    hideIcd9SuggestionList();
    const wywiad = document.getElementById('wizb_wywiad_w');
    if (wywiad?.tagName === 'TEXTAREA') {
      wywiad.focus({ preventScroll: true });
      const len = wywiad.value.length;
      try { wywiad.setSelectionRange(len, len); } catch (_) {}
      dbg('modIcd9Auto: schowano listę podpowiedzi, fokus na polu WYWIAD');
    } else {
      dbg('modIcd9Auto: schowano listę podpowiedzi, ale nie znalazłem pola WYWIAD');
    }
  }

  function modIcd9Auto() {
    const input = findIcd9SearchInput();
    pilnujRecznegoUzyciaIcd9(input);
    if (!input) {
      // Panel „Edycja wizyty” zamknięty (albo jeszcze niewidoczny) — resetujemy,
      // żeby przy następnym wejściu (ten sam pacjent lub inny — strona nie
      // przeładowuje się między wizytami) automatyzacja zadziałała od nowa.
      icd9AutoDone = false;
      icd9AutoPending = null;
      icd9AutoProba = 0;
      icd9Cache.uwagi = null;
      clearIcd9HideRetries();
      return;
    }
    if (icd9AutoDone) {
      // Dowód z konsoli (28.08.2026): po udanym wyborze kodu (fokus poszedł
      // już na WYWIAD, więc finishIcd9Selection się wykonał) tabela podpowiedzi
      // mimo to wciąż miała pełną treść i była widoczna — strona odtworzyła ją
      // PO naszym jednorazowym schowaniu (dogrywki w finishIcd9Selection kończą
      // się po 3s, a odtworzenie bywa późniejsze). Zamiast zgadywać dokładny
      // moment, egzekwujemy „schowane” na każdym ticku — ale TYLKO przez
      // ICD9_CHOWAJ_PO_AUTOMACIE_MS od zakończenia automatu i nigdy po ręcznym
      // użyciu pola (patrz wolnoChowacListeIcd9). Dawne „dopóki panel jest
      // otwarty” kasowało ręczne podpowiedzi lekarza (zrzut 18.09.2026).
      if (hideIcd9SuggestionList()) {
        dbg('modIcd9Auto: strona odtworzyła listę podpowiedzi po zakończeniu automatyki — chowam ponownie');
      }
      return;
    }

    if (!icd9AutoPending) {
      if (input.value.trim() !== '') return; // pole zajęte ręcznym wpisem — nie ruszamy

      if (!icd9Cache.uwagi?.isConnected) icd9Cache.uwagi = findUwagiZTerminarza();
      const uwagi = icd9Cache.uwagi;

      const text = uwagi ? (uwagi.value ?? uwagi.textContent ?? '') : '';
      let target = determineIcd9Target(text);
      if (!target && wywiadMaWniosekOLeki()) target = ICD9_CODE_TELE;
      // Bez wyzwalacza nie oznaczamy „done” — treść WYWIADU (szablon wizyty
      // receptowej) może pojawić się chwilę po uwagach z terminarza, więc
      // sprawdzamy dalej przy kolejnych tickach, dopóki panel jest otwarty.
      if (!target) return;
      if (icd9AlreadyAdded(target)) { icd9AutoDone = true; return; }

      icd9AutoPending = target;
      icd9AutoPendingSince = Date.now();
      icd9AutoProba = 1;
      zaplanujTickZa(ICD9_PENDING_TIMEOUT_MS + 50);
      dbg('modIcd9Auto: wpisuję kod ICD-9 ' + target + ' na podstawie uwag z terminarza i wyzwalam wyszukiwanie (próba 1/' + ICD9_MAX_PROB + ')');
      for (const t of icd9ElementyListy().tabele) t.style.display = ''; // cofnij ukrycie z finishIcd9Selection
      jakoAutomatIcd9(() => {
        input.value = target;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      if (!triggerIcd9Search(target, input)) {
        dbg('modIcd9Auto: f_uni_icd9_wyszukaj_kody niedostępna, próbuję przez onblur pola');
        jakoAutomatIcd9(() => {
          if (typeof input.onblur === 'function') {
            input.onblur();
          } else {
            input.focus({ preventScroll: true });
            input.blur();
          }
        });
      }
      return;
    }

    const teraz = Date.now();
    const row = findIcd9SuggestionRow(icd9AutoPending);
    if (!row) {
      // Limit próby sprawdza tick — gdy po wyszukiwaniu nic się w DOM nie
      // zmienia, nie byłoby kiedy (dawniej robił to interwał co 3 s).
      zaplanujTickZa(icd9AutoPendingSince + ICD9_PENDING_TIMEOUT_MS - teraz + 50);
      if (teraz - icd9AutoPendingSince > ICD9_PENDING_TIMEOUT_MS) {
        const stan = opiszListePodpowiedziIcd9(input);
        if (icd9AutoProba < ICD9_MAX_PROB) {
          icd9AutoProba++;
          icd9AutoPendingSince = teraz;
          dbg('modIcd9Auto: brak podpowiedzi dla kodu ' + icd9AutoPending + ' po ' + ICD9_PENDING_TIMEOUT_MS +
            'ms — ponawiam wyszukiwanie (próba ' + icd9AutoProba + '/' + ICD9_MAX_PROB + ') | ' + stan);
          for (const t of icd9ElementyListy().tabele) t.style.display = '';
          if (input.value.trim() !== icd9AutoPending) {
            jakoAutomatIcd9(() => {
              input.value = icd9AutoPending;
              input.dispatchEvent(new Event('input', { bubbles: true }));
            });
          }
          triggerIcd9Search(icd9AutoPending, input);
          zaplanujTickZa(ICD9_PENDING_TIMEOUT_MS + 50);
          return;
        }
        dbg('modIcd9Auto: brak podpowiedzi dla kodu ' + icd9AutoPending + ' po ' + ICD9_MAX_PROB + ' próbach — rezygnuję | ' + stan);
        if (input.value.trim() === icd9AutoPending) input.value = ''; // nie zostawiaj martwego tekstu w polu
        // Rezygnujemy z wyboru kodu, ale rozwinięta lista podpowiedzi zostawała
        // otwarta i zasłaniała pół ekranu (fokus szedł na WYWIAD, a niebieskie
        // menu wisiało dalej) — chowamy ją tak samo jak po udanym wyborze.
        icd9AutomatZakonczonyAt = Date.now();
        hideIcd9SuggestionListWithRetries();
        icd9AutoDone = true;
        icd9AutoPending = null;
      }
      return;
    }
    icd9AutomatZakonczonyAt = Date.now();
    dbg('modIcd9Auto: klik podpowiedzi ICD-9 ' + icd9AutoPending + ' + Enter');
    jakoAutomatIcd9(() => {
      row.click();
      pressEnter(input);
      input.blur();
    });
    icd9AutoDone = true;
    icd9AutoPending = null;
    // Chwilę później (żeby obsługa kliknięcia strony zdążyła dodać kod):
    // schowaj listę podpowiedzi i przenieś fokus na WYWIAD.
    setTimeout(finishIcd9Selection, 400);
  }

  // --- FOKUS NA WYWIAD PO OTWARCIU KARTY WIZYTY ---
  // Serum po otwarciu „Edycja wizyty” samo przywraca fokus na ostatnio
  // aktywne pole z POPRZEDNIEJ wizyty (onfocus="...f_wiz_ostatnio_aktywne_pole_ustaw(this)")
  // — jeśli ostatnio było to ICD10, nowa karta otwiera się z fokusem tam,
  // zamiast w polu WYWIAD. To przywracanie bywa asynchroniczne i czasem
  // wygrywa wyścig z naszym jednorazowym ustawieniem fokusu (stąd bywało, że
  // fokus mimo to zostawał na ICD10) — dlatego dogrywamy kilka prób w
  // pierwszych ~2s po otwarciu, zamiast ustawiać fokus tylko raz.

  let wywiadFokusStartDone = false;
  let wywiadFokusRetryTimers = [];

  function clearWywiadFokusRetries() {
    wywiadFokusRetryTimers.forEach(clearTimeout);
    wywiadFokusRetryTimers = [];
  }

  // --- TELEPORADA: pusty wiersz pod szablonem zgody ---
  // Przy wizycie teleporadowej pole WYWIAD ma już wstawiony gotowy szablon:
  //     Teleporada Potwierdzono tożsamość pacjenta
  //     Pacjent wyraża zgodę na teleporadę
  // Kursor lądował na końcu drugiej linijki, więc przed pisaniem właściwego
  // wywiadu trzeba było dwa razy nacisnąć Enter. Robimy to za użytkownika.
  let wywiadTeleporadaDone = false;

  function wywiadMaSzablonTeleporady(value) {
    const t = normalize(value); // małe litery + sklejone białe znaki + trim
    // endsWith, nie includes — dzięki temu nie ruszamy pola, jeśli lekarz
    // zdążył już coś dopisać pod szablonem.
    return t.includes('potwierdzono tożsamość pacjenta') && t.endsWith('teleporadę');
  }

  function dodajPustyWierszPoTeleporadzie(wywiad) {
    if (wywiadTeleporadaDone) return false;
    const value = wywiad.value || '';
    if (!wywiadMaSzablonTeleporady(value)) return false;

    // Jednorazowo na jedno otwarcie panelu — inaczej dogrywki (150/400/800/
    // 1500 ms) dokładałyby kolejne puste wiersze.
    wywiadTeleporadaDone = true;

    // Pusty wiersz już jest (np. lekarz sam go zrobił) — nie dokładamy drugiego.
    if (/\n[ \t]*\n[ \t]*$/.test(value)) return false;

    const nowa = value.replace(/\s+$/, '') + '\n\n';
    // Ten krok daje tick 41–48 ms przy każdej teleporadzie (log 27.10), a
    // samo przeniesienie fokusu przy zwykłej wizycie — nie. Mierzymy osobno
    // każdy etap, a najpierw wymuszamy zaległy układ strony, żeby jego koszt
    // (świeżo otwarty panel) nie doliczył się do handlerów Serum.
    const czasy = [];
    const krok = (nazwa, fn) => {
      const t0 = performance.now();
      mierz('tele:' + nazwa, fn);
      czasy.push(nazwa + ' ' + (performance.now() - t0).toFixed(1));
    };
    krok('uklad', () => wywiad.offsetHeight);
    // Natywny setter + zdarzenia — tak samo jak przy polu „Powód edycji”;
    // bez tego Serum może nie zauważyć zmiany i nie zapisać jej z wizytą.
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    krok('wartosc', () => {
      if (setter) setter.call(wywiad, nowa);
      else wywiad.value = nowa;
    });
    krok('input', () => wywiad.dispatchEvent(new Event('input', { bubbles: true })));
    krok('change', () => wywiad.dispatchEvent(new Event('change', { bubbles: true })));

    krok('focus', () => wywiad.focus({ preventScroll: true }));
    krok('kursor', () => {
      try { wywiad.setSelectionRange(nowa.length, nowa.length); } catch (_) {}
    });
    dbg('modWywiadFokusStart: teleporada — dodano pusty wiersz, kursor pod szablonem | ms: ' + czasy.join(', '));
    logujSluchaczeWywiadu(wywiad);
    return true;
  }

  // Kto słucha pola WYWIAD — raz na załadowanie strony. Atrybuty on* samego
  // pola i jego formularza oraz handlery jQuery (Serum ma je pod jQ) na polu,
  // formularzu i dokumencie (delegowane). Bez tego czas „input”/„change”
  // nie mówi, CZYJ to koszt.
  let sluchaczeWywiaduZalogowane = false;
  function logujSluchaczeWywiadu(wywiad) {
    if (sluchaczeWywiaduZalogowane) return;
    sluchaczeWywiaduZalogowane = true;
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const jq = uw.jQ || uw.jQuery;
    const opis = (el, nazwa) => {
      if (!el) return nazwa + ': brak';
      const czesci = [];
      for (const a of el.attributes || []) {
        if (a.name.startsWith('on')) czesci.push(a.name + '="' + a.value.replace(/\s+/g, ' ').slice(0, 80) + '"');
      }
      try {
        const ev = jq && jq._data ? jq._data(el, 'events') : null;
        if (ev) {
          for (const typ of Object.keys(ev)) {
            if (/^(input|change|focus|focusin|blur|focusout|key\w+)$/.test(typ)) {
              czesci.push('jQ ' + typ + '×' + ev[typ].length);
            }
          }
        }
      } catch (_) {}
      return nazwa + ': ' + (czesci.join(', ') || '—');
    };
    dbg('modWywiadFokusStart: słuchacze — ' + [
      opis(wywiad, 'pole'),
      opis(wywiad.form, 'form'),
      opis(document, 'document'),
    ].join(' | ').replace(/\d{5,}/g, '#'));
  }

  // Szablon teleporady bywa wstawiany przez Serum chwilę PO otwarciu panelu,
  // dlatego jedno i drugie idzie tą samą ścieżką z dogrywkami.
  function wywiadKrokStartowy(reason) {
    const wywiad = document.getElementById('wizb_wywiad_w');
    if (!isOverlayElementVisible(wywiad)) return;
    if (dodajPustyWierszPoTeleporadzie(wywiad)) return;
    focusWywiadNow(reason);
  }

  function focusWywiadNow(reason) {
    const wywiad = document.getElementById('wizb_wywiad_w');
    if (!isOverlayElementVisible(wywiad)) return;
    if (document.activeElement === wywiad) return; // już tam, nic do roboty
    if (wywiad.value.trim() !== '') return; // użytkownik już zaczął pisać — nie przeszkadzamy
    // Punkt odniesienia dla tele:focus — ten sam fokus przy zwykłej wizycie.
    mierz('wywiad:focus', () => wywiad.focus({ preventScroll: true }));
    const len = wywiad.value.length;
    try { wywiad.setSelectionRange(len, len); } catch (_) {}
    dbg('modWywiadFokusStart: przeniesiono fokus na pole WYWIAD (' + reason + ')');
  }

  function modWywiadFokusStart() {
    if (!panelWizytyOtwarty()) {
      wywiadFokusStartDone = false; // panel zamknięty — reset na następne otwarcie
      wywiadTeleporadaDone = false;
      clearWywiadFokusRetries();
      return;
    }
    if (wywiadFokusStartDone) return;
    // Automat ICD-9 trzyma fokus w polu wyszukiwania, dopóki czeka na listę
    // podpowiedzi — zabranie go teraz (ten moduł biegnie w TYM SAMYM ticku,
    // zaraz po modIcd9Auto) odpaliłoby onblur pola i widżet schowałby listę.
    // Po wyborze kodu finishIcd9Selection sam przenosi fokus na WYWIAD.
    // Tylko przez 2 s od wyzwolenia — zrzut #100 (18.09) pokazał, że fokus w
    // WYWIAD nie zamyka listy, a przy wolnym słowniku (3 × 8 s) lekarz
    // zostawałby bez kursora w polu na 24 s.
    if (icd9AutoPending && Date.now() - icd9AutoPendingSince < 2000) {
      zaplanujTickZa(icd9AutoPendingSince + 2000 - Date.now() + 20);
      return;
    }

    const wywiad = document.getElementById('wizb_wywiad_w');
    if (!isOverlayElementVisible(wywiad)) return;
    wywiadFokusStartDone = true;

    wywiadKrokStartowy('od razu po otwarciu');
    [150, 400, 800, 1500].forEach((delay) => {
      wywiadFokusRetryTimers.push(setTimeout(() => wywiadKrokStartowy('dogrywka +' + delay + 'ms'), delay));
    });
  }

  // --- AUTO-PROCEDURY ZE SŁOWNIKA PRODUKTÓW DODATKOWYCH (kody ICD-9) ---
  //
  // Gdy w polu BADANIE PRZEDMIOTOWE (textarea#wizb_opis_w) pojawią się wyniki
  // zawierające nazwę jednego z poniższych badań, do wizyty trzeba dopisać
  // odpowiedni produkt jednostkowy — Serum dokłada wtedy samo kod ICD-9
  // (WITAMINA B12 → O83, KWAS FOLIOWY → M41, FERRYTYNA → L05 itd.).
  //
  // Potwierdzone inspektorem:
  //   otwarcie słownika:
  //     <a class="a_akc" title="Dodaj produkty jednostkowe ze słownika
  //        produktów dodatkowych" onclick="javascript:f_poz_dodaj_produkty_dodatkowe();">+</a>
  //   wiersz słownika (okno div.przegladarka, np. div#_uf_przegladarka2):
  //     <tr class="tr_parzysty">
  //       <td>01.0010.119.11</td><td>5.01.00.0000164</td>
  //       <td class="l" style="font-weight:bold;">FERRYTYNA</td>
  //       <td>4</td><td>L05*1</td>
  //       <td><input id="poz_dod_prod_6" type="checkbox" value="6469316"
  //            onclick="f_poz_dodaj_dod_prod(this.value);"></td>
  //     </tr>
  //   dodane produkty lądują w div#div_swiadczenie_poz
  //
  // Ani id checkboxa (poz_dod_prod_N — numer porządkowy w słowniku), ani jego
  // value (6469316 — identyfikator sesyjny) nie są stałe, więc jedynym pewnym
  // punktem zaczepienia jest NAZWA procedury w komórce td.l. Z tego samego
  // powodu samo okno rozpoznajemy nie po tytule, tylko po tym, że zawiera
  // checkboxy wołające f_poz_dodaj_dod_prod — to definicja tego okna.

  // szukaj[] — warianty zapisu spotykane w wynikach wklejanych do pola.
  // Porównanie idzie po normalize(): małe litery, ciągi białych znaków
  // sklejone do jednej spacji.
  const PROC_DOD_REGULY = [
    { szukaj: ['witamina b12'], procedura: 'WITAMINA B12' },
    { szukaj: ['kwas foliowy'], procedura: 'KWAS FOLIOWY' },
    { szukaj: ['ferrytyna'], procedura: 'FERRYTYNA' },
    { szukaj: ['anty-ccp', 'anty ccp'], procedura: 'ANTY-CCP' },
    { szukaj: ['anty-hcv', 'anty hcv'], procedura: 'PRZECIWCIAŁA ANTY-HCV' },
    {
      szukaj: [
        'helicobacter pylori - antygen w kale',
        'helicobacter pylori antygen w kale',
        'antygen helicobacter pylori w kale',
      ],
      procedura: 'ANTYGEN H.PYLORI W KALE - TEST LABORATORYJNY',
    },
    // Multilab wkleja np. „p/c anty - TG  60.30 IU/ml” i „p/c anty -TPO  <8.00
    // IU/ml” (zrzut 16.11.2026) — różne odstępy wokół myślnika, więc warianty.
    // Pozycje są w sekcji „BUDŻET POWIERZONY OPIEKI KOORDYNOWANEJ” słownika
    // (5.01.00.0000179 / 0000177, kod świadczenia 22).
    {
      szukaj: ['p/c anty - tg ', 'p/c anty -tg ', 'p/c anty-tg ', 'p/c anty- tg '],
      procedura: 'ANTYTG (PRZECIWCIAŁA PRZECIW TYREOGLOBULINIE)',
    },
    {
      szukaj: ['p/c anty - tpo', 'p/c anty -tpo', 'p/c anty-tpo', 'p/c anty- tpo'],
      procedura: 'ANTYTPO (PRZECIWCIAŁA PRZECIW PEROKSYDAZIE TARCZYCOWEJ)',
    },
    // NT-proBNP, proBNP, pro BNP, NTpoBNP (literówka spotykana w wynikach) —
    // 5.01.00.0000174, ta sama sekcja opieki koordynowanej (zrzut 16.11).
    {
      szukaj: ['probnp', 'pro bnp', 'pro-bnp', 'ntpobnp', 'nt-pobnp', 'nt pobnp'],
      procedura: 'BNP (NT-PRO-BNP)',
    },
    // Wskaźnik albumina/kreatynina w moczu: w wynikach „ACR” (katalog badań
    // Serum: „ACR wskaźnik alb/krea”), czasem „UACR”. Trzy litery jako zwykły
    // podciąg trafiałyby w środek innych słów, dlatego `wzorzec` — „acr”
    // tylko jako osobny wyraz. Pozycja słownika z inspektora 20.11.2026:
    // td.l „UACR (WSKAŹNIK ALBUMINA/KREATYNINA W MOCZU)”, 5.01.00.0000176,
    // kod świadczenia 22, ICD-9 I09*1.
    {
      wzorzec: /(?<![\p{L}\d])u?acr(?![\p{L}\d])/u,
      procedura: 'UACR (WSKAŹNIK ALBUMINA/KREATYNINA W MOCZU)',
    },
  ];

  // Reguła ma albo listę podciągów `szukaj`, albo `wzorzec` (RegExp bez
  // flagi g — test() nie trzyma wtedy stanu). `tresc` już po normalize().
  function regulaPasuje(r, tresc) {
    return r.wzorzec ? r.wzorzec.test(tresc) : r.szukaj.some((s) => tresc.includes(s));
  }

  const PROC_DOD_SELEKTOR_CHK = 'input[type="checkbox"][onclick*="f_poz_dodaj_dod_prod"]';
  // Pisanie z ręki wymaga cierpliwości — treść dopiero powstaje. Ale
  // wklejenie (paste) i opuszczenie pola (change) to sygnały ZAKOŃCZONE:
  // nic więcej nie dojdzie, więc nie ma na co czekać.
  const PROC_DOD_DEBOUNCE_MS = 1500;
  const PROC_DOD_DEBOUNCE_GOTOWE_MS = 200;
  // Po 'paste' przeglądarka wysyła jeszcze 'input' (wtedy dopiero pole ma
  // nową treść). To okno sprawia, że tamten 'input' nie zdegraduje krótkiego
  // odliczania z powrotem do długiego.
  const PROC_DOD_OKNO_WKLEJENIA_MS = 400;
  const PROC_DOD_OKNO_TIMEOUT_MS = 8000;
  const PROC_DOD_KLIK_MS = 80;
  const PROC_DOD_DODANIE_TIMEOUT_MS = 6000;

  const procDodPodpiete = new WeakSet();
  const procDodBazowyTekst = new WeakMap();
  let procDodTimer = null;
  let procDodBiegnie = false;
  let procDodWklejenieAt = 0;
  // Procedury, które SAMI wstawiliśmy i które potwierdziła tabela ŚWIADCZEŃ.
  const procDodDodanePrzezNas = new Set();
  // Procedury skasowane ręcznie po naszym wstawieniu — do końca tej wizyty
  // nie dokładamy ich ponownie (patrz zapomnijHistorieProcedur).
  const procDodUsunieteRecznie = new Set();

  // „KWAS FOLIOWY.” w słowniku ma kropkę na końcu, w tabeli świadczeń też —
  // porównujemy nazwy bez niej i bez różnic w odstępach/wielkości liter.
  function normProcNazwe(text) {
    return normLabel(text).toUpperCase().replace(/\.+$/, '');
  }

  // Okno słownika = to div.przegladarka, w którym są checkboxy dodające
  // produkt. Nie ma potrzeby dopasowywania tytułu ani id okna.
  function znajdzOknoSlownika() {
    const chk = document.querySelector(PROC_DOD_SELEKTOR_CHK);
    if (!chk) return null;
    return chk.closest('div.przegladarka') || chk.closest('div') || null;
  }

  function znajdzCheckboxProcedury(okno, nazwa) {
    for (const chk of okno.querySelectorAll(PROC_DOD_SELEKTOR_CHK)) {
      const komorka = chk.closest('tr')?.querySelector('td.l');
      if (!komorka) continue;
      if (normProcNazwe(komorka.textContent) !== nazwa) continue;
      return chk;
    }
    return null;
  }

  // Sprawdzamy WYŁĄCZNIE dokładną treść komórek tabeli świadczeń. Zwykłe
  // przeszukanie textContent całego div#div_swiadczenie_poz dawałoby fałszywe
  // trafienia, bo jest tam też <select> „Produkt jednostkowy” z listą
  // wszystkich produktów w opcjach.
  function proceduraJuzDodana(nazwa) {
    const kontener = document.getElementById('div_swiadczenie_poz');
    if (!kontener) return false;
    for (const td of kontener.querySelectorAll('td')) {
      if (normProcNazwe(td.textContent) === nazwa) return true;
    }
    return false;
  }

  // Skasowanie pozycji z ŚWIADCZEŃ jest jednoznaczną decyzją lekarza: kod ma
  // tam NIE być. Wcześniej automat tego nie odróżniał — widział „wyzwalacz w
  // BADANIU PRZEDMIOTOWYM jest, kodu nie ma” i przy najbliższej zmianie treści
  // pola (dalsze pisanie opisu wystarczy) dokładał kod z powrotem. Dlatego
  // pilnujemy tego, co sami wstawiliśmy: jeśli potwierdzona przez nas pozycja
  // znika z tabeli, znaczy że usunięto ją ręcznie — i do końca tej wizyty
  // przestajemy ją proponować.
  function wykryjReczneUsunieciaProcedur() {
    if (!procDodDodanePrzezNas.size) return;
    // Brak kontenera = tabela świadczeń akurat się przerysowuje. Wtedy „nie ma
    // wiersza” nie znaczy „skasowano”, więc nie wyciągamy żadnych wniosków.
    if (!document.getElementById('div_swiadczenie_poz')) return;

    for (const nazwa of [...procDodDodanePrzezNas]) {
      if (proceduraJuzDodana(nazwa)) continue;
      procDodDodanePrzezNas.delete(nazwa);
      procDodUsunieteRecznie.add(nazwa);
      dbg('modProceduryDodatkowe: „' + nazwa + '” usunięta ręcznie ze ŚWIADCZEŃ — nie dodaję jej ponownie w tej wizycie');
    }
  }

  // Nowa wizyta (świeży panel edycji) zaczyna z czystym kontem — blokada
  // dotyczy wyłącznie wizyty, w której lekarz skasował kod.
  function zapomnijHistorieProcedur() {
    procDodDodanePrzezNas.clear();
    procDodUsunieteRecznie.clear();
  }

  function brakujaceProcedury(tekst) {
    const tresc = normalize(tekst);
    if (!tresc) return [];
    return PROC_DOD_REGULY.filter(
      (r) => regulaPasuje(r, tresc) &&
        !procDodUsunieteRecznie.has(r.procedura) &&
        !proceduraJuzDodana(r.procedura)
    );
  }

  function otworzSlownikProduktow() {
    const link = document.querySelector('a[onclick*="f_poz_dodaj_produkty_dodatkowe"]');
    if (isOverlayElementVisible(link)) {
      link.click();
      return true;
    }
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (typeof uw.f_poz_dodaj_produkty_dodatkowe === 'function') {
      uw.f_poz_dodaj_produkty_dodatkowe();
      return true;
    }
    return false;
  }

  // --- Słownik NIEWIDOCZNY na czas automatu (3.199) ---
  // Użytkownik 18.12: po „Wklej ostatnie wyniki” dalej „mignęło”. Log 13:01
  // (serum-log-20261218-130125): wyniki pobrane w tle (234 ms), zakładek nikt
  // nie przełączał — migało już tylko TO okno: automat otwiera słownik
  // (uf_pokaz_div, pełnoekranowe #_uf_przegladarka2 z listą badań FERRYTYNA,
  // ANTYTG… na przyciemnionym tle) i po ~0,8 s sam go zamyka.
  // uf_pokaz_div/uf_schowaj_div (kod-serum/laboratorium-wyniki-2026-12-18.txt)
  // robią przy tym jeszcze dwie widoczne rzeczy:
  //   uf_selecty_on_off(0) — WSZYSTKIM <select> strony inline visibility:hidden
  //     i lang=<poziom sprzed otwarcia>; przy zamknięciu uf_selecty_on_off(1)
  //     → pola wyboru wizyty mrugałyby mimo ukrytego okna,
  //   window.scrollTo(0,0) przy otwarciu i przy zamknięciu → skok na górę.
  // Na czas automatu: okno i przesłona poziomu +1 (oraz każde okno
  // z checkboxami słownika, gdyby poziom był inny) i komunikat wczytywania
  // dostają opacity 0 bez klikania — nie visibility, bo findPueCloseButton
  // szuka krzyżyka po widoczności; selecty schowane przez to otwarcie zostają
  // widoczne; skok na (0,0) cofamy w obsłudze 'scroll' (leci przed
  // malowaniem klatki). Gdy automat zostawia okno do ręcznego dokończenia,
  // zdjęcie ukrycia po prostu je pokazuje — jak dawniej.
  const procDodUkryjStyl = document.createElement('style');
  procDodUkryjStyl.id = 'serum-ui-procdod-ukryj';
  let procDodUkryty = false;

  function ukryjSlownikNaCzasAutomatu() {
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const poziom = Number(uw.uf_p_poziom_div);
    const ukryj = ['div.przegladarka:has(' + PROC_DOD_SELEKTOR_CHK + ')', '#_uf_komunikat', '#_uf_przeslona_komunikat'];
    let selecty = '';
    if (Number.isInteger(poziom) && poziom >= 0) {
      ukryj.push('#_uf_przegladarka' + (poziom + 1), '#_uf_przeslona' + (poziom + 1));
      selecty = ' select[lang="' + poziom + '"] { visibility: visible !important; }';
    }
    procDodUkryjStyl.textContent = ukryj.join(', ') + ' { opacity: 0 !important; pointer-events: none !important; }' + selecty;
    document.documentElement.appendChild(procDodUkryjStyl);
    procDodUkryty = true;

    const x0 = window.scrollX;
    const y0 = window.scrollY;
    // Tylko skok dokładnie na (0,0) — zwykłe przewijanie kółkiem w tej
    // chwili zostaje nietknięte.
    const cofnijSkok = () => {
      if ((x0 || y0) && window.scrollX === 0 && window.scrollY === 0) window.scrollTo(x0, y0);
    };
    window.addEventListener('scroll', cofnijSkok, { passive: true });
    const t0 = Date.now();
    return () => {
      window.removeEventListener('scroll', cofnijSkok);
      cofnijSkok(); // scrollTo(0,0) z zamknięcia jest synchroniczne — zdarzenie przyszłoby już po nas
      procDodUkryjStyl.remove();
      procDodUkryty = false;
      return Date.now() - t0;
    };
  }

  async function czekajNaSlownik() {
    const doKiedy = Date.now() + PROC_DOD_OKNO_TIMEOUT_MS;
    for (;;) {
      const okno = znajdzOknoSlownika();
      if (okno) return okno;
      if (Date.now() >= doKiedy) return null;
      await sleepMs(50);
    }
  }

  // Po „Wstaw” czekamy RAZ na wszystkie pozycje naraz. Zwraca listę tych,
  // których mimo to nie widać w tabeli świadczeń.
  async function czekajNaDodanie(nazwy) {
    const doKiedy = Date.now() + PROC_DOD_DODANIE_TIMEOUT_MS;
    for (;;) {
      const brak = nazwy.filter((n) => !proceduraJuzDodana(n));
      if (!brak.length) return [];
      if (Date.now() >= doKiedy) return brak;
      await sleepMs(50);
    }
  }

  // Potwierdzone inspektorem:
  //   <a class="a_akc" href="javascript:void(0)"
  //      onclick="javascript:f_poz_rysuj_wybrane_dodatkowe_produkty('T');">Wstaw</a>
  function znajdzPrzyciskWstaw(okno) {
    const byOnclick = okno.querySelector('a[onclick*="f_poz_rysuj_wybrane_dodatkowe_produkty"]');
    if (byOnclick) return byOnclick;
    for (const el of okno.querySelectorAll('a.a_akc, a, button')) {
      if (normLabel(el.textContent) === 'Wstaw') return el;
    }
    return null;
  }

  async function zaznaczProcedure(nazwa) {
    const okno = znajdzOknoSlownika();
    if (!okno) return 'brak-okna';

    const chk = znajdzCheckboxProcedury(okno, nazwa);
    if (!chk) {
      dbg('modProceduryDodatkowe: w słowniku nie ma pozycji „' + nazwa + '” — pomijam');
      return 'brak-pozycji';
    }
    if (chk.checked) {
      dbg('modProceduryDodatkowe: „' + nazwa + '” jest już zaznaczona w słowniku — pomijam');
      return 'juz-zaznaczona';
    }

    chk.click();
    // f_poz_dodaj_dod_prod() SAMO NICZEGO NIE DODAJE — tylko zapamiętuje wybór;
    // do tabeli świadczeń pozycje trafiają dopiero po kliknięciu „Wstaw”.
    // Dlatego tu nie ma co czekać na wiersz w div#div_swiadczenie_poz (wcześniej
    // czekaliśmy tak do 6s na KAŻDEJ pozycji — stąd brała się cała powolność).
    // Wystarczy krótko ustąpić pola stronie i sprawdzić, czy „ptaszek” został.
    await sleepMs(PROC_DOD_KLIK_MS);
    const poKliku = znajdzCheckboxProcedury(znajdzOknoSlownika() || okno, nazwa);
    if (!poKliku?.checked) {
      dbg('modProceduryDodatkowe: „' + nazwa + '” nie zaznaczyła się w słowniku');
      return 'nie-zaznaczono';
    }
    return 'zaznaczono';
  }

  async function dodajProceduryDodatkowe(reguly, opis) {
    dbg(
      'modProceduryDodatkowe: w BADANIU PRZEDMIOTOWYM wykryto ' +
        reguly.map((r) => r.procedura).join(', ') +
        ' — otwieram słownik produktów dodatkowych (niewidoczny)'
    );

    // Okno modalne zabiera fokus — zapamiętujemy, gdzie stał kursor, żeby po
    // zamknięciu oddać pole dokładnie w tym samym miejscu.
    const wracamDoOpisu = document.activeElement === opis;
    const kursor = wracamDoOpisu ? opis.selectionStart : null;
    const przywrocFokus = () => {
      if (!wracamDoOpisu || !opis.isConnected) return;
      opis.focus({ preventScroll: true });
      try { opis.setSelectionRange(kursor, kursor); } catch (_) {}
    };

    // Ukrycie zdejmujemy na KAŻDEJ drodze wyjścia: okno zostawione do ręcznego
    // dokończenia (brak „Wstaw”/krzyżyka, spóźnione otwarcie) ma być widać.
    const pokaz = ukryjSlownikNaCzasAutomatu();
    try {
      if (!otworzSlownikProduktow()) {
        dbg('modProceduryDodatkowe: nie znalazłem przycisku otwierającego słownik — przerywam');
        return;
      }

      if (!(await czekajNaSlownik())) {
        dbg('modProceduryDodatkowe: słownik nie otworzył się w ' + PROC_DOD_OKNO_TIMEOUT_MS + 'ms — przerywam');
        return;
      }

      const zaznaczone = [];
      for (const reg of reguly) {
        if ((await zaznaczProcedure(reg.procedura)) === 'zaznaczono') zaznaczone.push(reg.procedura);
      }

      if (zaznaczone.length) {
        const oknoDoWstawienia = znajdzOknoSlownika();
        const wstaw = oknoDoWstawienia ? znajdzPrzyciskWstaw(oknoDoWstawienia) : null;
        if (!wstaw) {
          dbg('modProceduryDodatkowe: nie znalazłem przycisku „Wstaw” — zostawiam okno otwarte do ręcznego zatwierdzenia');
          przywrocFokus();
          return;
        }
        dbg('modProceduryDodatkowe: zaznaczono ' + zaznaczone.join(', ') + ' — klikam „Wstaw”');
        wstaw.click();

        const brak = await czekajNaDodanie(zaznaczone);
        // Zapamiętujemy tylko pozycje POTWIERDZONE w tabeli — inaczej pozycja,
        // która nigdy się nie wstawiła, zostałaby zaraz uznana za „skasowaną
        // ręcznie” i zablokowana na resztę wizyty.
        for (const nazwa of zaznaczone) {
          if (!brak.includes(nazwa)) procDodDodanePrzezNas.add(nazwa);
        }
        if (brak.length) {
          dbg('modProceduryDodatkowe: po „Wstaw” nadal brak w ŚWIADCZENIACH: ' + brak.join(', '));
        } else {
          dbg('modProceduryDodatkowe: ŚWIADCZENIA potwierdziły ' + zaznaczone.join(', '));
        }
      } else {
        dbg('modProceduryDodatkowe: nie było nic nowego do zaznaczenia');
      }

      const oknoKoncowe = znajdzOknoSlownika();
      if (!oknoKoncowe) {
        dbg('modProceduryDodatkowe: słownik zamknął się sam');
      } else {
        const krzyzyk = findPueCloseButton(oknoKoncowe);
        if (krzyzyk) {
          krzyzyk.click();
          dbg('modProceduryDodatkowe: zamknięto słownik');
        } else {
          dbg('modProceduryDodatkowe: nie znalazłem krzyżyka słownika — zostawiam okno otwarte');
        }
      }

      przywrocFokus();
    } finally {
      const ms = pokaz();
      dbg('modProceduryDodatkowe: słownik ' + (znajdzOknoSlownika() ? 'ZOSTAJE (widoczny)' : 'zamknięty') +
        ' — był niewidoczny przez ' + ms + 'ms');
    }
  }

  function opoznienieProcedur() {
    return Date.now() - procDodWklejenieAt < PROC_DOD_OKNO_WKLEJENIA_MS
      ? PROC_DOD_DEBOUNCE_GOTOWE_MS
      : PROC_DOD_DEBOUNCE_MS;
  }

  // Zdarzenia pola odświeżają odliczanie (piszesz dalej — czekamy dalej).
  function zaplanujSprawdzenieProcedur(opis, gotowe) {
    if (gotowe) procDodWklejenieAt = Date.now();
    if (procDodTimer) clearTimeout(procDodTimer);
    procDodTimer = setTimeout(() => {
      procDodTimer = null;
      sprawdzProceduryDodatkowe(opis);
    }, opoznienieProcedur());
  }

  // Ścieżka zapasowa z uiTick() — NIE odświeża odliczania. Inaczej przy
  // tickach lecących co sekundę (zegar sesji) termin przesuwałby się w
  // nieskończoność i sprawdzenie nigdy by nie wystartowało.
  function upewnijSieZeSprawdzeniZaplanowane(opis) {
    if (procDodTimer) return;
    procDodTimer = setTimeout(() => {
      procDodTimer = null;
      sprawdzProceduryDodatkowe(opis);
    }, opoznienieProcedur());
  }

  async function sprawdzProceduryDodatkowe(opis) {
    if (!opis?.isConnected) return;
    // Zmiana w trakcie poprzedniego przebiegu — nie gubimy jej, tylko
    // odkładamy na po zamknięciu słownika.
    if (procDodBiegnie) { zaplanujSprawdzenieProcedur(opis); return; }

    const tekst = opis.value || '';
    if (tekst === procDodBazowyTekst.get(opis)) return;
    // Punkt odniesienia przesuwamy ZAWSZE, niezależnie od wyniku — dzięki
    // temu ta sama treść nie jest analizowana w kółko.
    procDodBazowyTekst.set(opis, tekst);

    // Zanim cokolwiek dołożymy — odnotuj to, co lekarz w międzyczasie skasował.
    wykryjReczneUsunieciaProcedur();

    const brakuje = brakujaceProcedury(tekst);
    if (!brakuje.length) {
      const tresc = normalize(tekst);
      const trafienia = PROC_DOD_REGULY.filter((r) => regulaPasuje(r, tresc));
      const zablokowane = trafienia.filter((r) => procDodUsunieteRecznie.has(r.procedura)).map((r) => r.procedura);
      const juzSa = trafienia.filter((r) => !procDodUsunieteRecznie.has(r.procedura)).map((r) => r.procedura);
      if (juzSa.length) {
        dbg('modProceduryDodatkowe: wykryto ' + juzSa.join(', ') + ', ale są już w ŚWIADCZENIACH — nic nie robię');
      }
      if (zablokowane.length) {
        dbg('modProceduryDodatkowe: wykryto ' + zablokowane.join(', ') + ', ale skasowano je ręcznie — nie przywracam');
      }
      return;
    }

    // „Czy zapisać świadczenie” odznaczone = ta wizyta świadczenia w ogóle
    // nie zapisuje (np. sama porada bez rozliczenia) — dodawanie kodów ICD-9
    // byłoby bez sensu. Checkbox nieznaleziony to co innego niż odznaczony:
    // wtedy nie blokujemy, bo nie mamy pewności co do stanu.
    const chkZapisz = findZapiszSwiadczenieCheckbox();
    if (chkZapisz && !chkZapisz.checked) {
      dbg('modProceduryDodatkowe: „Czy zapisać świadczenie” odznaczone — pomijam ' + brakuje.map((r) => r.procedura).join(', '));
      return;
    }

    procDodBiegnie = true;
    try {
      await dodajProceduryDodatkowe(brakuje, opis);
    } catch (e) {
      dbg('modProceduryDodatkowe: wyjątek — ' + (e?.message || e));
    } finally {
      procDodBiegnie = false;
    }
  }

  function modProceduryDodatkowe() {
    const opis = document.getElementById('wizb_opis_w');
    if (!opis) return;

    if (!procDodPodpiete.has(opis)) {
      procDodPodpiete.add(opis);
      zapomnijHistorieProcedur();
      // Treść zastana przy pierwszym zobaczeniu pola jest punktem odniesienia:
      // samo otwarcie wizyty z gotowymi wynikami niczego nie uruchamia,
      // reagujemy wyłącznie na zmianę/wklejenie. Punkt odniesienia trzymamy
      // PRZY ELEMENCIE (WeakMap), nie w zmiennej modułu — wcześniej dowolny
      // tick potrafił go nadpisać świeżo wklejoną treścią i zmiana przepadała.
      procDodBazowyTekst.set(opis, opis.value || '');
      opis.addEventListener('paste', () => {
        // Treść sprzed wklejenia — po niej poznamy, które wiersze są NOWE.
        // Samo ACR liczymy dopiero w 'input' (niżej): 'paste' leci PRZED
        // wstawieniem tekstu. 3.161 liczyło w setTimeout(0) po 'paste' i na
        // żywo (30.11, wklejenie z lab-to-serum) nic nie dopisało, choć ta
        // sama treść w teście dawała wynik — test wstawiał tekst synchronicznie.
        acrPrzedWklejeniem.set(opis, opis.value || '');
        zaplanujSprawdzenieProcedur(opis, true);
      });
      opis.addEventListener('change', () => zaplanujSprawdzenieProcedur(opis, true));
      opis.addEventListener('input', (e) => {
        // 'input' przychodzi, gdy tekst JUŻ jest w polu. inputType wklejenia
        // (Ctrl+V i środkowy przycisk: EditAction ePaste → insertFromPaste,
        // z Ctrl → insertFromPasteAsQuotation; upuszczenie → insertFromDrop)
        // odróżnia je od pisania — wtedy nic nie liczymy.
        const wklejenie = ACR_RE_WKLEJENIE.test(e.inputType || '');
        if (wklejenie) {
          const przed = acrPrzedWklejeniem.get(opis) ?? procDodBazowyTekst.get(opis) ?? '';
          const zPaste = acrPrzedWklejeniem.has(opis);
          acrPrzedWklejeniem.delete(opis);
          // Mikrozadanie, nie wprost: execCommand wewnątrz obsługi 'input'
          // Firefox odrzuca (false — trwa jeszcze akcja edycji), a zaraz po
          // niej działa i Ctrl+Z zdejmuje sam wiersz ACR
          // (test-ipom/test-wklejenie-ff.html, Firefox 160).
          queueMicrotask(() => uzupelnijUacr(opis, przed, e.inputType + (zPaste ? '' : ', bez paste')));
        }
        zaplanujSprawdzenieProcedur(opis, wklejenie);
      });
      dbg('modProceduryDodatkowe: obserwuję pole BADANIE PRZEDMIOTOWE (na start ' + (opis.value || '').length + ' znaków)');
      return;
    }

    // Ręczne skasowanie sprawdzamy na każdym ticku, a nie dopiero przy zmianie
    // treści pola — decyzja lekarza ma być zapamiętana od razu, także wtedy gdy
    // panel wizyty zdąży się w międzyczasie przerysować. Koszt zerowy, dopóki
    // sami niczego nie wstawiliśmy (funkcja wychodzi na pustym zbiorze).
    wykryjReczneUsunieciaProcedur();

    // Zapasowe wykrywanie zmiany: gdyby zdarzenie nie doszło (Serum podmienia
    // treść pola własnymi funkcjami, a wtedy „input” nie leci). Koszt: jeden
    // odczyt właściwości na tick — bez układu strony i bez serializacji DOM.
    if ((opis.value || '') !== procDodBazowyTekst.get(opis)) upewnijSieZeSprawdzeniZaplanowane(opis);
  }

  // --- ACR wyliczany z wklejonych wyników (3.161, format i wyzwalacz 3.163,
  //     przycisk „Skopiuj ostatnie wyniki” 3.165) ---
  // lab-to-serum i nasz przycisk „Wklej ostatnie wyniki” (do 3.190 „Skopiuj…”) dają wiersze
  // „nazwa  wartość jednostka (normy)”, np.
  //   Albumina w moczu  <0.30 mg/dl (do 2.00)
  //   Kreatynina w moczu  56.30 mg/dl (28.00 - 217.00)
  // Po wklejeniu obu do BADANIA PRZEDMIOTOWEGO dopisujemy tuż pod nimi (3.166),
  // z jednym pustym wierszem nad i pod, w formacie ze wzoru użytkownika (30.11.2026):
  //   ACR < 5,33  mg/g  (< 30 mg/g)
  // ACR [mg/g] = albumina [mg/l] / kreatynina [g/l]; norma KDIGO A1 < 30.
  // Jednostki tylko znane — inna jednostka = nic nie liczymy (log).
  const ACR_RE_WKLEJENIE = /^insertFrom(?:Paste|Drop)/;
  const acrPrzedWklejeniem = new WeakMap();
  const UACR_RE_ALB = /^[ \t]*(?:mikro)?albumina w moczu[ \t]+([<>]?)[ \t]*(\d+(?:[.,]\d+)?)[ \t]*(mg\/dl|mg\/l)\b/im;
  const UACR_RE_KREA = /^[ \t]*kreatynina w moczu[ \t]+([<>]?)[ \t]*(\d+(?:[.,]\d+)?)[ \t]*(mg\/dl|mmol\/l|[µμu]mol\/l)(?![\p{L}])/imu;
  const UACR_NA_MG_L = { 'mg/dl': 10, 'mg/l': 1 };
  const UACR_NA_G_L = { 'mg/dl': 0.01, 'mmol/l': 0.11312, 'µmol/l': 0.00011312 };
  const UACR_RE_WIERSZ_ACR = /^[ \t]*u?acr(?![\p{L}\d])/imu;
  // 3.167: ACR wyliczony już przez laboratorium — gdziekolwiek we wklejonych
  // wynikach (nie tylko na początku wiersza przy albuminie), pod dowolną
  // z nazw: „ACR”/„UACR” jako osobny wyraz, „albumina/kreatynina”,
  // „alb/krea”, „wskaźnik albumin…”. Wtedy nic nie liczymy ani nie dopisujemy.
  const UACR_RE_LAB_ACR = /(?<![\p{L}\d])u?acr(?![\p{L}\d])|albumin\p{L}*[ \t]*\/[ \t]*kreatynin|(?<![\p{L}])alb\.?[ \t]*\/[ \t]*krea|wskaźnik[ \t]+albumin/iu;
  // 3.186: wiersz, w którym laboratorium pisze, że ACR NIE dało się wyliczyć,
  // to nie wynik ACR. Wyniki z 11.12.2026 (albumina „<0.30 mg/dl”):
  //   Uwagi  ACR wskaźnik albumina/kreatynina-brak możliwości wyliczenia
  // 3.167–3.185 brały go za ACR z laboratorium — nic nie liczyły, a 3.168
  // przenosiło tę uwagę pod albuminę i kreatyninę. Teraz liczymy sami (ACR < …).
  const UACR_RE_LAB_BRAK = /brak[ \t]+możliwości[ \t]+(?:wy|ob)liczeni|nie[ \t]+(?:można|da[ \t]+się)[ \t]+(?:wy|ob)liczyć|niemożliw\p{L}*[ \t]+(?:do[ \t]+)?(?:wy|ob)liczeni/iu;
  const uacrWierszLab = (wiersz) => UACR_RE_LAB_ACR.test(wiersz) && !UACR_RE_LAB_BRAK.test(wiersz);
  // 3.187 (prośba użytkownika 15.12.2026): gdy sami wyliczamy ACR, uwaga
  // laboratorium o braku wyliczenia z akapitu albuminy i kreatyniny znika.
  // Tylko wiersz, który jest WYŁĄCZNIE tą uwagą: opcjonalne „Uwagi”, potem
  // ACR/wskaźnik/albumina…, na końcu „brak możliwości wyliczenia” (lub
  // „nie można wyliczyć”, „niemożliwe do wyliczenia”). Wiersz z czymś
  // jeszcze po tej frazie zostaje (mógłby nieść inną uwagę laboratorium).
  const UACR_RE_UWAGA_BRAK = /^[ \t]*(?:uwagi[ \t]*:?[ \t]*)?(?:u?acr|wskaźnik|albumin)[^\n]*?(?:brak[ \t]+możliwości[ \t]+(?:wy|ob)liczenia|nie[ \t]+(?:można|da[ \t]+się)[ \t]+(?:wy|ob)liczyć|niemożliw\p{L}*[ \t]+(?:do[ \t]+)?(?:wy|ob)liczenia)[ \t.!]*$/iu;

  // Zakres [od, doK) wiersza-uwagi do usunięcia (z jednym znakiem nowego
  // wiersza) w akapicie [startAk, koniecAk), tylko w świeżo wklejonym
  // fragmentcie `nowe`; null, gdy takiego wiersza nie ma.
  function uacrUwagaBrak(tekst, startAk, koniecAk, nowe) {
    let p = startAk;
    while (p < koniecAk) {
      let e = tekst.indexOf('\n', p);
      if (e < 0 || e > koniecAk) e = koniecAk;
      const wiersz = tekst.slice(p, e);
      if (p >= nowe.od && e <= nowe.doK && UACR_RE_LAB_ACR.test(wiersz) && UACR_RE_UWAGA_BRAK.test(wiersz)) {
        return e < tekst.length ? { od: p, doK: e + 1, wiersz } : { od: Math.max(0, p - 1), doK: e, wiersz };
      }
      p = e + 1;
    }
    return null;
  }

  // Podmiana { od, doK, wstaw } zmieniająca `tekst` w `nowy` (wspólny
  // początek i koniec obcięte) — jeden zakres, więc jeden krok Ctrl+Z.
  function uacrRoznica(tekst, nowy) {
    const z = uacrZakresNowego(tekst, nowy);
    return { od: z.od, doK: z.doK, wstaw: nowy.slice(z.od, nowy.length - (tekst.length - z.doK)) };
  }

  // Pierwsze dopasowanie ACR z laboratorium we fragmencie (wiersz po wierszu,
  // z pominięciem „brak możliwości wyliczenia”) albo null.
  function uacrLabAcr(fragment) {
    if (!UACR_RE_LAB_ACR.test(fragment)) return null;
    for (const wiersz of fragment.split('\n')) {
      if (uacrWierszLab(wiersz)) return UACR_RE_LAB_ACR.exec(wiersz);
    }
    return null;
  }
  const UACR_NORMA = 30;
  const UACR_ZNACZNIK = ' <<-------'; // jak outOfRangeMarker w lab-to-serum

  function uacrLiczba(s) {
    return parseFloat(s.replace(',', '.'));
  }

  // Zakres { od, do: doK } fragmentu dodanego do `tekst` względem `przed`
  // (wspólny początek i koniec obcięte).
  function uacrZakresNowego(tekst, przed) {
    let p = 0;
    const max = Math.min(tekst.length, przed.length);
    while (p < max && tekst[p] === przed[p]) p++;
    let k = 0;
    while (k < max - p && tekst[tekst.length - 1 - k] === przed[przed.length - 1 - k]) k++;
    return { od: p, doK: tekst.length - k };
  }

  // 3.168: wiersz ACR z laboratorium (laboratorium podaje go NAD albuminą
  // i kreatyniną — zrzut 02.12.2026: „ACR wskaźnik albumina/kreatynina …”,
  // „Albumina w moczu …”, „Kreatynina w moczu …”, dalej inne wyniki) trafia
  // tam, gdzie nasz wyliczony ACR (3.166): tuż pod albuminą i kreatyniną,
  // z jednym pustym wierszem nad i pod. Tylko gdy jest jedynym takim wierszem
  // w ich akapicie i należy do świeżo wklejonego fragmentu; inaczej (osobny
  // akapit, kilka wierszy) zostaje, jak był. Zwraca podmianę całego akapitu.
  function przeniesAcrLab(tekst, a, k, nowe, lab) {
    let od = tekst.lastIndexOf('\n', Math.min(a.index, k.index) - 1) + 1;
    while (od > 0) {
      const pop = tekst.lastIndexOf('\n', od - 2) + 1;
      if (!tekst.slice(pop, od - 1).trim()) break;
      od = pop;
    }
    let doK = tekst.indexOf('\n', Math.max(a.index + a[0].length, k.index + k[0].length));
    if (doK < 0) doK = tekst.length;
    while (doK < tekst.length) {
      const nast = tekst.indexOf('\n', doK + 1);
      if (!tekst.slice(doK + 1, nast < 0 ? tekst.length : nast).trim()) break;
      doK = nast < 0 ? tekst.length : nast;
    }
    const wiersze = tekst.slice(od, doK).split('\n');
    const nrWiersza = (poz) => tekst.slice(od, poz).split('\n').length - 1;
    const iA = nrWiersza(a.index);
    const iK = nrWiersza(k.index);
    const iAcr = [];
    for (let i = 0; i < wiersze.length; i++) {
      if (i !== iA && i !== iK && uacrWierszLab(wiersze[i])) iAcr.push(i);
    }
    const juz = 'ACR już wyliczony w wynikach („' + lab + '”';
    if (iAcr.length !== 1) return { pomin: juz + (iAcr.length ? ', ' + iAcr.length + ' wiersze z ACR przy albuminie' : ', poza akapitem albuminy i kreatyniny') + ')' };
    const i = iAcr[0];
    let startAcr = od;
    for (let j = 0; j < i; j++) startAcr += wiersze[j].length + 1;
    if (startAcr < nowe.od || startAcr + wiersze[i].length > nowe.doK) return { pomin: juz + ', wiersz ACR sprzed wklejenia)' };
    const reszta = wiersze.slice();
    reszta.splice(i, 1);
    const ostatni = Math.max(iA, iK) - (Math.max(iA, iK) > i ? 1 : 0);
    const nad = reszta.slice(0, ostatni + 1).join('\n');
    const pod = reszta.slice(ostatni + 1).join('\n');
    const wstaw = nad + '\n\n' + wiersze[i] + (pod ? '\n\n' + pod : '');
    if (wstaw === wiersze.join('\n')) return { pomin: juz + ', już pod albuminą i kreatyniną)' };
    return { od, doK, wstaw, przeniesiono: lab };
  }

  // Czysta funkcja: zwraca { od, doK, wstaw } (podmiana tekst[od, doK) na
  // wstaw; dopisanie ma od = doK) albo { pomin: powód } / null.
  function wyliczWstawienieUacr(tekst, przed) {
    const a = UACR_RE_ALB.exec(tekst);
    const k = UACR_RE_KREA.exec(tekst);
    if (!a || !k) return null;
    // Tylko świeżo wklejone wyniki — nie stare wiersze zastane w polu.
    if (przed.includes(a[0].trim()) && przed.includes(k[0].trim())) return null;

    // Akapit (wiersze bez pustego między nimi) z oboma wynikami.
    const poczatek = Math.min(a.index, k.index);
    const koniecWiersza = Math.max(a.index + a[0].length, k.index + k[0].length);
    const miedzy = tekst.slice(poczatek, koniecWiersza);
    const rozneAkapity = /\n[ \t]*\n/.test(miedzy);

    // Laboratorium samo podało ACR we wklejonych wynikach — nie liczymy,
    // najwyżej przenosimy jego wiersz pod albuminę i kreatyninę (3.168).
    const nowe = przed ? uacrZakresNowego(tekst, przed) : { od: 0, doK: tekst.length };
    const lab = uacrLabAcr(tekst.slice(nowe.od, nowe.doK));
    if (lab) {
      if (rozneAkapity) return { pomin: 'ACR już wyliczony w wynikach („' + lab[0] + '”)' };
      return przeniesAcrLab(tekst, a, k, nowe, lab[0]);
    }
    if (rozneAkapity) return { pomin: 'albumina i kreatynina w różnych akapitach' };
    let koniec = tekst.indexOf('\n', koniecWiersza);
    if (koniec < 0) koniec = tekst.length;
    // Rozciągnij do końca akapitu (kolejne niepuste wiersze).
    while (koniec < tekst.length) {
      const nast = tekst.indexOf('\n', koniec + 1);
      const wiersz = tekst.slice(koniec + 1, nast < 0 ? tekst.length : nast);
      if (!wiersz.trim()) break;
      koniec = nast < 0 ? tekst.length : nast;
    }
    let start = tekst.lastIndexOf('\n', poczatek - 1) + 1;
    // UACR/ACR już jest w akapicie albo zaraz za nim — nie dublujemy.
    const poAkapicie = tekst.slice(koniec).replace(/^\s+/, '');
    const pierwszyPo = poAkapicie.split('\n', 1)[0];
    // 3.186: wiersz „ACR … brak możliwości wyliczenia” nie jest wynikiem.
    const wierszAcr = (w) => UACR_RE_WIERSZ_ACR.test(w) && !UACR_RE_LAB_BRAK.test(w);
    if (tekst.slice(start, koniec).split('\n').some(wierszAcr) || wierszAcr(pierwszyPo)) {
      return { pomin: 'UACR/ACR już jest przy wynikach' };
    }

    if (k[1]) return { pomin: 'kreatynina z „' + k[1] + '” — iloraz nieokreślony' };
    const jA = a[3].toLowerCase();
    const jK = k[3].toLowerCase().replace(/^[μu]/, 'µ');
    const albMgL = uacrLiczba(a[2]) * UACR_NA_MG_L[jA];
    const kreaGL = uacrLiczba(k[2]) * UACR_NA_G_L[jK];
    if (!(albMgL >= 0) || !(kreaGL > 0)) return { pomin: 'wartości nie do policzenia' };
    const uacr = albMgL / kreaGL;

    const wartosc = (a[1] ? a[1] + ' ' : '') + uacr.toFixed(2).replace('.', ',');
    let wiersz = 'ACR ' + wartosc + '  mg/g  (< ' + UACR_NORMA + ' mg/g)';
    if (a[1] !== '<' && uacr >= UACR_NORMA) wiersz += UACR_ZNACZNIK;
    // 3.187: uwaga laboratorium „ACR … brak możliwości wyliczenia” z akapitu
    // albuminy i kreatyniny (nad nimi, między nimi albo pod) — usuwana; ACR
    // wstawiamy już do tekstu bez niej.
    let startAk = start;
    while (startAk > 0) {
      const pop = tekst.lastIndexOf('\n', startAk - 2) + 1;
      if (!tekst.slice(pop, startAk - 1).trim()) break;
      startAk = pop;
    }
    const uwaga = uacrUwagaBrak(tekst, startAk, koniec, przed ? uacrZakresNowego(tekst, przed) : { od: 0, doK: tekst.length });
    let baza = tekst;
    let kw = koniecWiersza;
    if (uwaga) {
      baza = tekst.slice(0, uwaga.od) + tekst.slice(uwaga.doK);
      if (uwaga.od < kw) kw -= uwaga.doK - uwaga.od;
    }
    // 3.166: tuż pod albuminą i kreatyniną (nie na końcu akapitu, gdzie
    // lądował za innymi wynikami), z jednym pustym wierszem nad i pod.
    let pozycja = baza.indexOf('\n', kw);
    if (pozycja < 0) pozycja = baza.length;
    const dalej = baza.slice(pozycja + 1);
    const potrzebaPustegoPod = pozycja < baza.length && /^[ \t]*\S/.test(dalej);
    const wstaw = '\n\n' + wiersz + (potrzebaPustegoPod ? '\n' : '');
    if (!uwaga) return { od: pozycja, doK: pozycja, wstaw, uacr };
    const nowy = baza.slice(0, pozycja) + wstaw + baza.slice(pozycja);
    return { ...uacrRoznica(tekst, nowy), uacr, wiersz, usunietaUwaga: uwaga.wiersz.trim() };
  }

  function uacrOpisZmiany(w) {
    return w.przeniesiono
      ? 'przeniesiono wiersz ACR z laboratorium („' + w.przeniesiono + '”) pod albuminę i kreatyninę'
      : 'dopisano „' + (w.wiersz || w.wstaw.trim()) + '” (' + w.uacr.toFixed(3) + ' mg/g)' +
        (w.usunietaUwaga ? ', usunięto uwagę laboratorium „' + w.usunietaUwaga + '”' : '');
  }

  // Przycisk „Wklej ostatnie wyniki” (dawniej „Skopiuj…”, modLabKopiujWyniki) wstawia tekst
  // setterem + niezaufanym 'input' BEZ inputType — wyzwalacz z wklejenia go
  // nie widzi (acr-wklejenie-diag 01.12.2026: 3.163–3.164 na tej drodze nic
  // nie dopisały, a ręczne wklejenie dawało „ACR: wklejenie (insertFromPaste)”).
  // Dlatego ACR wchodzi tam od razu do tekstu wyników: do pola i do schowka.
  function dopiszAcrDoWynikow(text) {
    const w = wyliczWstawienieUacr(text, '');
    if (w?.pomin) dbg('ACR: nie wyliczam — ' + w.pomin + ' (Wklej ostatnie wyniki)');
    else if (w) {
      dbg('ACR: ' + uacrOpisZmiany(w) + ' (Wklej ostatnie wyniki)');
      text = text.slice(0, w.od) + w.wstaw + text.slice(w.doK);
    }
    const h = wyliczWstawienieHoma(text, '');
    if (h?.pomin) dbg('HOMA-IR: nie wyliczam — ' + h.pomin + ' (Wklej ostatnie wyniki)');
    else if (h) {
      dbg('HOMA-IR: ' + homaOpisZmiany(h) + ' (Wklej ostatnie wyniki)');
      text = text.slice(0, h.od) + h.wstaw + text.slice(h.doK);
    }
    return text;
  }

  // Podmiana opis.value[w.od, w.doK) na w.wstaw z zachowaniem cofania.
  function wstawWyliczenieDoOpisu(opis, w) {
    const tekst = opis.value || '';
    const kursor = opis.selectionEnd;
    let wstawiono = false;
    // execCommand zachowuje cofanie (Ctrl+Z, jeden krok) i sam wysyła 'input';
    // przy przeniesieniu (3.168) podmienia zaznaczony akapit.
    if (document.activeElement === opis) {
      opis.setSelectionRange(w.od, w.doK);
      try { wstawiono = document.execCommand('insertText', false, w.wstaw); } catch (_) {}
    }
    if (!wstawiono || opis.value === tekst) {
      opis.value = tekst;
      opis.setRangeText(w.wstaw, w.od, w.doK, 'end');
      opis.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const nowyKursor = kursor >= w.doK ? kursor + w.wstaw.length - (w.doK - w.od) : (kursor > w.od ? w.od + w.wstaw.length : kursor);
    opis.setSelectionRange(nowyKursor, nowyKursor);
  }

  function uzupelnijUacr(opis, przed, skad) {
    if (!opis?.isConnected) return;
    const tekst = opis.value || '';
    if (tekst === przed) { dbg('ACR: wklejenie (' + skad + ') — treść pola bez zmian'); return; }
    const w = wyliczWstawienieUacr(tekst, przed);
    // Jedna linia na wklejenie — potwierdzenie z życia, że wyzwalacz działa.
    if (!w) dbg('ACR: wklejenie (' + skad + ') — brak nowej pary albumina + kreatynina w moczu');
    else if (w.pomin) dbg('ACR: nie wyliczam — ' + w.pomin);
    else {
      wstawWyliczenieDoOpisu(opis, w);
      dbg('ACR: ' + uacrOpisZmiany(w) + ' (' + skad + ')');
    }
    // 3.172: HOMA-IR — na treści już z ewentualnym ACR (osobny krok Ctrl+Z).
    const h = wyliczWstawienieHoma(opis.value || '', przed);
    if (h?.pomin) dbg('HOMA-IR: nie wyliczam — ' + h.pomin);
    else if (h) {
      wstawWyliczenieDoOpisu(opis, h);
      dbg('HOMA-IR: ' + homaOpisZmiany(h) + ' (' + skad + ')');
    }
  }

  // --- HOMA-IR z glukozy i insuliny na czczo (3.172) ---
  // Blok glucoseInsulin (CONFIG_LAB.resultGroups, lab-to-serum tak samo):
  //   Glukoza na czczo  5,2 mmol/l (3.9 - 5.5)
  //   Glukoza 120 min  4,7 mmol/l (do 7.7)
  //   Insulina  9.24 uU/ml (2.60 - 24.90) <<-------
  //   Insulina po 120 min.  20.55 uU/ml
  // Pod blokiem (ostatni kolejny wiersz Glukoza…/Insulina…), z pustym
  // wierszem nad i pod — wzór użytkownika 03.12.2026: „HOMA-IR 2.14”.
  // HOMA-IR = glukoza [mmol/l] × insulina [µU/ml] / 22,5 (mg/dl: / 405).
  const HOMA_RE_GLU = /^[ \t]*glukoza na czczo[ \t]+([<>]?)[ \t]*(\d+(?:[.,]\d+)?)[ \t]*(mmol\/l|mg\/dl)(?![\p{L}])/imu;
  // Sama „Insulina” lub „Insulina na czczo” — nie „Insulina po 120 min”.
  const HOMA_RE_INS = /^[ \t]*insulina(?:[ \t]+na czczo)?[ \t]+([<>]?)[ \t]*(\d+(?:[.,]\d+)?)[ \t]*([µμu]i?u\/ml|mi?u\/l)(?![\p{L}])/imu;
  const HOMA_NA_MMOL_L = { 'mmol/l': 1, 'mg/dl': 1 / 18 };
  const HOMA_RE_WIERSZ_BLOKU = /^[ \t]*(?:glukoza|insulina)(?![\p{L}])/iu;
  const HOMA_RE_JUZ = /(?<![\p{L}])homa(?![\p{L}])/iu;
  const HOMA_NORMA = 2.0;

  function wyliczWstawienieHoma(tekst, przed) {
    const g = HOMA_RE_GLU.exec(tekst);
    const i = HOMA_RE_INS.exec(tekst);
    if (!g || !i) return null;
    // Tylko świeżo wklejone wyniki — nie stare wiersze zastane w polu.
    if (przed.includes(g[0].trim()) && przed.includes(i[0].trim())) return null;
    const nowe = przed ? uacrZakresNowego(tekst, przed) : { od: 0, doK: tekst.length };
    if (HOMA_RE_JUZ.test(tekst.slice(nowe.od, nowe.doK))) return { pomin: 'HOMA już jest w wynikach' };
    if (g[1] || i[1]) return { pomin: 'wynik z „' + (g[1] || i[1]) + '” — wskaźnik nieokreślony' };

    // Koniec bloku: od późniejszego z dwóch wierszy w dół, póki kolejne
    // wiersze to Glukoza…/Insulina… (np. po 120 min).
    let pozycja = tekst.indexOf('\n', Math.max(g.index + g[0].length, i.index + i[0].length));
    if (pozycja < 0) pozycja = tekst.length;
    while (pozycja < tekst.length) {
      const nast = tekst.indexOf('\n', pozycja + 1);
      const wiersz = tekst.slice(pozycja + 1, nast < 0 ? tekst.length : nast);
      if (!HOMA_RE_WIERSZ_BLOKU.test(wiersz)) break;
      pozycja = nast < 0 ? tekst.length : nast;
    }
    const dalej = tekst.slice(pozycja + 1);
    const pierwszyPo = dalej.replace(/^\s+/, '').split('\n', 1)[0];
    if (HOMA_RE_JUZ.test(pierwszyPo)) return { pomin: 'HOMA-IR już jest pod wynikami' };

    const gluMmol = uacrLiczba(g[2]) * HOMA_NA_MMOL_L[g[3].toLowerCase()];
    const ins = uacrLiczba(i[2]);
    if (!(gluMmol > 0) || !(ins >= 0)) return { pomin: 'wartości nie do policzenia' };
    const homa = gluMmol * ins / 22.5;
    let wiersz = 'HOMA-IR ' + homa.toFixed(2) + '  (< ' + HOMA_NORMA.toFixed(1) + ')';
    if (homa >= HOMA_NORMA) wiersz += UACR_ZNACZNIK;
    const potrzebaPustegoPod = pozycja < tekst.length && /^[ \t]*\S/.test(dalej);
    return { od: pozycja, doK: pozycja, wstaw: '\n\n' + wiersz + (potrzebaPustegoPod ? '\n' : ''), homa };
  }

  function homaOpisZmiany(h) {
    return 'dopisano „' + h.wstaw.trim() + '” (' + h.homa.toFixed(3) + ')';
  }

  // --- AUTO LOGIN (osobny watcher) ---

  function bootLogin() {
    const LOGIN_DONE_KEY = 'serum_auto_login_done_v1';
    const CONFIG = {
      autofillGraceMs: 300,
      maxWaitMs: 45_000,
      pollMs: 300,
      // Stałe identyfikatory pól na ekranie logowania Serum (potwierdzone
      // inspektorem: <input id="inp_log" type="text" name="login"> oraz
      // <input id="inp_pass" type="password" name="password">, oba wskazywane
      // przez <label for="...">). Dzięki nim pola znajdujemy jednym
      // getElementById zamiast przemiatania wszystkich label/th/td/span/div
      // na stronie (findByLabel) — to zostaje wyłącznie jako awaryjna ścieżka,
      // gdyby Serum kiedyś zmieniło identyfikatory.
      loginId: 'inp_log',
      passwordId: 'inp_pass',
      loginSelectors: [
        'input[autocomplete="username"]',
        'input[name*="login" i]',
        'input[id*="login" i]',
        'input[name*="user" i]',
      ],
      passwordSelectors: ['input[type="password"]'],
    };

    let submitTimer = null;
    let loginObserver = null;
    let loginField = null;
    let passwordField = null;
    let loginArmed = false;
    let loginSubmitted = false;
    let loginCleared = false;

    // --- Bezpiecznik: seria nieudanych logowań (wygasłe hasło) ------------
    // Serum wymusza zmianę hasła raz na miesiąc. Menedżer haseł podstawia
    // wtedy STARE hasło, logowanie się nie udaje, strona wraca na ekran
    // logowania (czasem przez moduł przekierowania z 404) — i auto-submit
    // natychmiast wysyła to samo jeszcze raz. Pętla kręci się w kółko,
    // a użytkownik nie ma nawet kiedy wpisać nowego hasła.
    //
    // Liczymy PRÓBY WYSŁANIA, nie komunikaty błędu — dzięki temu bezpiecznik
    // nie zależy od żadnego tekstu ani układu strony po stronie Serum.
    // Licznik zeruje się, gdy jesteśmy już w aplikacji (istnieje zegar sesji
    // span#czas_sesji_pozostaly_info), więc zostają w nim wyłącznie próby
    // NIEUDANE POD RZĄD.
    const PROBY_KEY = AUTO_LOGIN_PROBY_KEY;
    const MAX_PROB = AUTO_LOGIN_MAX_PROB;
    // localStorage, nie sessionStorage: pętla przechodzi przez przeładowania
    // strony, a blokada ma obowiązywać też w nowo otwartej karcie — inaczej
    // pierwsza rzecz, jaką zrobi użytkownik po zablokowaniu (otworzy Serum na
    // nowo), wrzuciłaby go z powrotem w tę samą pętlę.
    const ZEGAR_SESJI_ID = 'czas_sesji_pozostaly_info';
    // Pętla kręci się w sekundach. Dwie próby oddalone o kilka minut to
    // normalna praca (logowanie rano, potem po przerwie), a nie seria —
    // stary licznik przepada, żeby blokada nie „narastała” przez tygodnie
    // z pojedynczych, niezwiązanych ze sobą logowań.
    const SERIA_OKNO_MS = AUTO_LOGIN_SERIA_OKNO_MS;
    const BANER_ID = 'serum-ui-login-blokada';

    function zerujProby() {
      try { localStorage.removeItem(PROBY_KEY); } catch (_) {}
    }

    function zapiszProby(n) {
      try { localStorage.setItem(PROBY_KEY, JSON.stringify({ n, t: Date.now() })); } catch (_) {}
    }

    function wczytajProby() {
      try {
        const raw = localStorage.getItem(PROBY_KEY);
        if (!raw) return 0;
        const dane = JSON.parse(raw);
        const n = Number(dane?.n) || 0;
        const t = Number(dane?.t) || 0;
        // od < 0: próba zapisana przy zegarze do przodu (RTC przed NTP) —
        // bez tego seria nie wygasałaby, dopóki zegar jej nie dogoni.
        const od = Date.now() - t;
        if (!n || od < 0 || od > SERIA_OKNO_MS) { zerujProby(); return 0; }
        return n;
      } catch (_) { zerujProby(); return 0; }
    }

    // Czytane RAZ na wczytanie strony i dalej trzymane w pamięci: licznik
    // zmienia się najwyżej raz na stronę (jedna próba logowania), więc nie ma
    // powodu odpytywać localStorage w pętli poll co 300ms.
    let probySerii = wczytajProby();

    // Serum odsyła po złych danych na /index.html?blad=… (1 błędne dane,
    // 2.N próba N z 3, 3 konto zablokowane — serum-struktura
    // struktura/logowanie.md). To pewny znak złego hasła, więc blokujemy już
    // po PIERWSZEJ takiej odpowiedzi: każde kolejne auto-wysłanie starego hasła
    // przybliża blokadę konta. Licznik serii (MAX_PROB) zostaje jako bezpiecznik
    // dla pętli bez kodu błędu (np. 404 po stronie serwera).
    const bladKod = new URLSearchParams(location.search).get('blad') || '';
    const bladDanych = /^[123](\.|$)/.test(bladKod);
    if (bladDanych && probySerii < MAX_PROB) {
      probySerii = MAX_PROB;
      zapiszProby(probySerii);
      dbg('bootLogin: Serum zwróciło błąd danych logowania (blad=' + bladKod + ') — auto-logowanie wstrzymane');
    }

    function autoLogowanieZablokowane() { return probySerii >= MAX_PROB; }

    function odblokujAutoLogowanie(zrodlo) {
      probySerii = 0;
      zerujProby();
      document.getElementById(BANER_ID)?.remove();
      dbg('bootLogin: licznik nieudanych prób wyzerowany (' + zrodlo + ')');
    }

    function pokazBanerBlokady() {
      if (!document.body || document.getElementById(BANER_ID)) return;

      const baner = document.createElement('div');
      baner.id = BANER_ID; // patrz OWN_UI_IDS — nie ma wyzwalać ticka
      Object.assign(baner.style, {
        position: 'fixed',
        zIndex: '2147483647',
        left: '0',
        right: '0',
        top: '0',
        // Niski (~30 px), żeby nie zasłaniał pól logowania w nagłówku Serum.
        padding: '4px 12px',
        background: '#c62828',
        color: '#fff',
        font: '600 12px/1.3 system-ui, -apple-system, sans-serif',
        boxShadow: '0 2px 10px rgba(0,0,0,.35)',
        display: 'flex',
        alignItems: 'center',
        gap: '14px',
      });

      const tresc = document.createElement('span');
      tresc.style.flex = '1';
      tresc.textContent =
        (bladDanych
          ? 'Auto-logowanie zatrzymane: Serum odrzuciło hasło. '
          : 'Auto-logowanie zatrzymane po ' + MAX_PROB + ' nieudanych próbach z rzędu. ') +
        'Pewnie wymuszona zmiana hasła, a menedżer podstawia stare — wpisz nowe ręcznie i zaloguj się.';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Wznów auto-logowanie';
      Object.assign(btn.style, {
        flex: '0 0 auto',
        padding: '2px 10px',
        border: '1px solid rgba(255,255,255,.6)',
        borderRadius: '5px',
        background: 'transparent',
        color: '#fff',
        font: 'inherit',
        cursor: 'pointer',
      });
      btn.addEventListener('click', () => odblokujAutoLogowanie('przycisk w banerze'));

      baner.append(tresc, btn);
      document.body.appendChild(baner);
    }

    function isVisible(el) {
      return el?.isConnected && el.offsetParent !== null;
    }

    function matchesLabel(node, target) {
      const want = normalize(target);
      const own = [...node.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE || (n.nodeType === Node.ELEMENT_NODE && n.childElementCount === 0))
        .map((n) => n.textContent)
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      if (own === want) return true;
      const full = normalize(node.textContent || '');
      return full === want && full.length <= 40;
    }

    function findByLabel(label) {
      for (const node of document.querySelectorAll('label, th, td, span, div, legend')) {
        if (!matchesLabel(node, label)) continue;
        if (node.htmlFor) {
          const linked = document.getElementById(node.htmlFor);
          if (isVisible(linked)) return linked;
        }
        const row = node.closest('tr');
        if (row) {
          for (const cell of [...row.querySelectorAll('td, th')].slice(1)) {
            const input = cell.querySelector('input:not([type="checkbox"]), textarea');
            if (isVisible(input)) return input;
          }
        }
        const nested = node.parentElement?.querySelector('input:not([type="checkbox"]), textarea');
        if (isVisible(nested)) return nested;
      }
      return null;
    }

    // Kolejność: najpierw stałe ID, potem selektory, a przemiatanie etykiet
    // (findByLabel — jedyna naprawdę kosztowna ścieżka) DOPIERO na końcu, jako
    // awaryjna. Wcześniej findByLabel szło pierwsze, więc pełny skan strony
    // wykonywał się przy każdym odpytaniu, także na ekranie logowania, gdzie
    // getElementById załatwia sprawę natychmiast.
    function findLoginField() {
      if (isVisible(loginField)) return loginField;
      const byId = document.getElementById(CONFIG.loginId);
      if (isVisible(byId)) { loginField = byId; return byId; }
      for (const sel of CONFIG.loginSelectors) {
        const el = document.querySelector(sel);
        if (isVisible(el)) { loginField = el; return el; }
      }
      loginField = findByLabel('login');
      return loginField;
    }

    function findPasswordField() {
      if (isVisible(passwordField)) return passwordField;
      const byId = document.getElementById(CONFIG.passwordId);
      if (isVisible(byId)) { passwordField = byId; return byId; }
      for (const sel of CONFIG.passwordSelectors) {
        const el = document.querySelector(sel);
        if (isVisible(el)) { passwordField = el; return el; }
      }
      passwordField = findByLabel('hasło');
      return passwordField;
    }

    function isLoginPage() {
      // Bramka nr 1 (najtańsza): bez JAKIEGOKOLWIEK pola hasła w dokumencie
      // to na pewno nie jest ekran logowania. Odsiewa całą aplikację po
      // zalogowaniu jednym selektorem, zanim ruszymy cokolwiek droższego.
      if (!document.querySelector('input[type="password"]')) return false;
      // Bramka nr 2: pola logowania (teraz po ID — patrz wyżej).
      if (!findLoginField() || !findPasswordField()) return false;
      // Dopiero na końcu pełna serializacja tekstu strony — panel „PODPIS
      // ELEKTRONICZNY” też ma pole typu password i nie wolno go pomylić z
      // ekranem logowania. Warunki są w koniunkcji, więc przeniesienie tego
      // testu na koniec nie zmienia wyniku, a w praktyce prawie nigdy tu nie
      // dochodzimy.
      return !document.body?.textContent?.includes('PODPIS ELEKTRONICZNY');
    }

    function credentialsReady() {
      const login = findLoginField();
      const password = findPasswordField();
      return Boolean((login?.value || '').trim() && (password?.value || '').trim());
    }

    function dispatchEnter(field) {
      field?.focus({ preventScroll: true });
      for (const type of ['keydown', 'keypress', 'keyup']) {
        field?.dispatchEvent(new KeyboardEvent(type, {
          key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true,
        }));
      }
    }

    function submitLogin() {
      if (!isLoginPage() || loginSubmitted || !credentialsReady()) return false;
      if (autoLogowanieZablokowane()) {
        pokazBanerBlokady();
        dbg('submitLogin: WSTRZYMANE — ' + probySerii + ' nieudane próby z rzędu (hasło do zmiany?)');
        return false;
      }

      const password = findPasswordField();
      const login = findLoginField();
      const form = login?.closest('form') || password?.closest('form');

      loginSubmitted = true;
      // Zapisujemy PRZED wysłaniem — zaraz po nim strona się przeładowuje.
      probySerii += 1;
      zapiszProby(probySerii);
      try { sessionStorage.setItem(LOGIN_DONE_KEY, '1'); } catch (_) {}
      loginObserver?.disconnect();

      dbg('submitLogin: auto-submit logowania (próba ' + probySerii + '/' + MAX_PROB + ')');
      dispatchEnter(password);
      if (form?.requestSubmit) form.requestSubmit();
      else form?.querySelector('button[type="submit"], input[type="submit"]')?.click();

      return true;
    }

    function scheduleSubmit() {
      if (loginSubmitted || !isLoginPage() || submitTimer) return;
      if (autoLogowanieZablokowane()) { pokazBanerBlokady(); return; }
      submitTimer = setTimeout(() => {
        submitTimer = null;
        if (credentialsReady()) submitLogin();
      }, CONFIG.autofillGraceMs);
    }

    function armLogin() {
      if (loginArmed || !isLoginPage()) return;
      // Blokada = zero obserwatorów i zero listenerów na ekranie logowania.
      // Sam formularz działa normalnie, tylko nikt go nie wysyła za użytkownika.
      if (autoLogowanieZablokowane()) { pokazBanerBlokady(); return; }

      if (!loginCleared) {
        loginCleared = true;
        try { sessionStorage.removeItem(LOGIN_DONE_KEY); } catch (_) {}
      }

      loginArmed = true;

      loginObserver = new MutationObserver(scheduleSubmit);
      loginObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['value'],
      });

      document.addEventListener('input', scheduleSubmit, true);
      document.addEventListener('change', scheduleSubmit, true);
      scheduleSubmit();
      setTimeout(scheduleSubmit, 800);
      setTimeout(scheduleSubmit, 2000);
      setTimeout(scheduleSubmit, 4000);
    }

    const pollStart = Date.now();
    const poll = setInterval(() => {
      // Zegar sesji istnieje tylko w zalogowanej aplikacji: to dowód, że
      // logowanie się powiodło, więc seria nieudanych prób jest przerwana.
      // Przy okazji gasimy poll — na stronie aplikacji nie ma już czego pilnować.
      if (document.getElementById(ZEGAR_SESJI_ID)) {
        if (probySerii) odblokujAutoLogowanie('udane logowanie');
        clearInterval(poll);
        return;
      }
      armLogin();
      if (loginArmed && credentialsReady() && !loginSubmitted) scheduleSubmit();
      if (loginSubmitted || Date.now() - pollStart > CONFIG.maxWaitMs) clearInterval(poll);
    }, CONFIG.pollMs);

    GM_registerMenuCommand?.('Auto Enter (logowanie)', () => {
      loginSubmitted = false;
      // Ręczne wywołanie z menu to świadoma decyzja — zdejmuje blokadę.
      odblokujAutoLogowanie('menu: Auto Enter');
      try { sessionStorage.removeItem(LOGIN_DONE_KEY); } catch (_) {}
      submitLogin();
    });

    GM_registerMenuCommand?.('Wznów auto-logowanie (zeruj licznik prób)', () => {
      odblokujAutoLogowanie('menu: zeruj licznik');
      loginArmed = false;
      armLogin();
    });
  }

  // --- PO ZALOGOWANIU: auto klik „Wizyty (EDM)” na stronie startowej ---

  // Flaga tylko w pamięci (nie w sessionStorage) — resetuje się naturalnie przy
  // każdym świeżym wczytaniu strony, więc nie utyka na „1” między sesjami.
  let dashboardNavDone = false;

  function isDashboardPage() {
    // Strona startowa to osobne wczytanie strony: klik „Wizyty (EDM)”
    // (f_wizyty_nowe → document.ex.submit) przeładowuje kartę — log 28.09:
    // klik 07:43:51.019, skrypt wstrzyknięty na nowo 07:43:51. Na stronie
    // roboczej ten moduł nie ma więc nic do roboty, a płacił za tekst całego
    // <body> na każdym ticku (5,4 s dziennie, skoki do 270 ms). Bramka O(1):
    // widżet poczty wewnętrznej („Odebrane”), z którego i tak korzysta
    // maNieprzeczytanaWiadomosc() — źródło strony startowej z cache Firefoksa.
    if (!document.getElementById('tab_poczta_wew_zakladki')) return false;
    // \s+ zamiast normalizacji całego tekstu (kopia z jedną spacją) — ten sam
    // wynik bez drugiej dużej alokacji.
    const t = document.body?.textContent || '';
    return /ważne\s+informacje/i.test(t) && /terminarz\s+na\s+dziś/i.test(t);
  }

  function findWizytyEdmLink() {
    const anchors = [...document.querySelectorAll('a')].filter(
      (el) => normLabel(el.textContent) === 'Wizyty (EDM)' && isOverlayElementVisible(el)
    );
    if (anchors.length) return anchors[0];

    for (const el of document.querySelectorAll('div, span, td, li')) {
      if (normLabel(el.textContent) !== 'Wizyty (EDM)') continue;
      if (!isOverlayElementVisible(el)) continue;
      return el;
    }
    return null;
  }

  // Nieprzeczytana wiadomość w „ODEBRANE” (wiersz wytłuszczony): Serum i tak
  // zawraca na stronę startową, dopóki się jej nie przeczyta, więc auto klik
  // kręciłby się w kółko. Wiersze odebranych mają lang="odebrane", nagłówek
  // (tr_naglowek, też pogrubiony) go nie ma.
  function maNieprzeczytanaWiadomosc() {
    for (const tr of document.querySelectorAll('tr[lang="odebrane"]')) {
      for (const el of tr.querySelectorAll('td, td *')) {
        if (parseInt(getComputedStyle(el).fontWeight, 10) >= 600) return true;
      }
    }
    return false;
  }

  // Bezpiecznik na pętlę z innego powodu: jeśli wracamy na stronę startową
  // niecałą minutę po naszym kliku, drugi raz już nie klikamy.
  const KLUCZ_DASHBOARD_KLIK = 'serum_dashboard_nav_klik';

  function modDashboardNav() {
    if (dashboardNavDone) return;
    if (!isDashboardPage()) return;

    if (maNieprzeczytanaWiadomosc()) {
      dashboardNavDone = true;
      dbg('modDashboardNav: nieprzeczytana wiadomość w ODEBRANE — bez auto kliku „Wizyty (EDM)”');
      return;
    }
    let ostatni = 0;
    try { ostatni = Number(sessionStorage.getItem(KLUCZ_DASHBOARD_KLIK)) || 0; } catch (e) {}
    // Znacznik z przyszłości (od < 0) = zegar cofnięty po kliku, nie pętla.
    // 02.11: OptiPlex wstał z RTC ~1 h do przodu, klik zapisał 14:58:36,
    // NTP cofnęło zegar na 13:59, a sessionStorage przetrwało restarty
    // Firefoksa — auto klik stał do 14:59 („różnica” ujemna < 60 s).
    const od = Date.now() - ostatni;
    if (od >= 0 && od < 60_000) {
      dashboardNavDone = true;
      dbg('modDashboardNav: powrót na stronę startową tuż po auto kliku — nie klikam ponownie (pętla?)');
      return;
    }

    const link = findWizytyEdmLink();
    if (!link) {
      dbg('modDashboardNav: strona startowa wykryta, ale link „Wizyty (EDM)” nie znaleziony');
      return;
    }

    dashboardNavDone = true;
    try { sessionStorage.setItem(KLUCZ_DASHBOARD_KLIK, String(Date.now())); } catch (e) {}
    dbg('modDashboardNav: klik „Wizyty (EDM)” po zalogowaniu');
    link.click();
  }

  // --- HISTORIA WIZYT: lista wczytywana w tle od otwarcia wizyty, potem „Rozwiń” ---
  //
  // Pomiary 30.10.2026 (Firefox, prawdziwe Serum):
  //  - wolne jest samo ap_wizyty_nowe_hist.historia_wizyt_lista_html: ~1 MB
  //    HTML, TTFB 15 ms, ale przesył 13 s (logi: mediana 4 s, p90 12 s, max 35 s);
  //  - Serum samo wczytuje sekcję historii (formularz, #wizhist_wizyty, funkcje
  //    wizhist_*) przy otwarciu wizyty, brakuje tylko „Filtruj”;
  //  - serwer obsługuje zapytania sesji równolegle: sondy rysuj_zakladki w
  //    trakcie wczytywania 111–146 ms, przed 116–137 ms;
  //  - wizhist_f_zastosuj_filtr(…, '', 'N'): 'N' = bez przesłony „Trwa
  //    przetwarzanie danych” (f_wiz_przeslona), '' = bez wize_historia_rozwin;
  //  - wstawienie listy w ukrytą zakładkę ~210 ms wątku, wize_hist_zwin('1')
  //    w ukryciu 2 ms, wejście w zakładkę ~150 ms układu.
  // Pusta lista = #wizhist_wizyty bez dzieci (zmierzone), wypełniona = 1 dziecko.

  // Kod strony: strażnik odpowiedzi wczytywanej w tle. Bez przesłony lekarz
  // może zamknąć wizytę w trakcie wczytywania, a callback Serum
  // (wizhist_fr_zastosuj_filtr) wstawia listę do #wizhist_wizyty, który akurat
  // jest w DOM — czyli do historii NASTĘPNEGO pacjenta. Odpowiedź trafia więc
  // do Serum tylko wtedy, gdy lista i wizyta są te same co przy wysłaniu.
  // Przy okazji wstawienie (~210 ms) czeka, aż lekarz przestanie pisać (1 s
  // bez klawisza) albo wejdzie w zakładkę.
  function historiaWTleStronie() {
    if (window.__serumUiHistoriaWTle) return;
    var proto = XMLHttpRequest.prototype;
    var open = proto.open;
    var send = proto.send;
    var RE = /(?:^|\/)ap_wizyty_nowe_hist\.historia_wizyt_lista_html\b/;
    var zadanie = null;
    var podpiety = false;
    var nr = 0;
    var ostatniKlawisz = 0;
    function naKlawisz() { ostatniKlawisz = performance.now(); }
    function kluczWizyty() {
      var p = document.getElementById('wizhist_hid_idpacjenta');
      var k = document.getElementById('wizhist_hid_idkontaktu');
      return (p ? p.value : '') + '|' + (k ? k.value : '');
    }
    function zakladkaWidoczna() {
      var s = document.getElementById('wize_sekcja_historia');
      return !!s && s.getClientRects().length > 0;
    }
    function emit(nrZadania, tekst) {
      try {
        document.dispatchEvent(new CustomEvent('serum-historia-tlo', { detail: nrZadania + '\t' + tekst }));
      } catch (e) {}
    }
    proto.open = function (method, url) {
      this.__serumHistoria = RE.test(String(url));
      return open.apply(this, arguments);
    };
    proto.send = function () {
      if (zadanie !== null && this.__serumHistoria) {
        podpiety = true;
        var dla = zadanie;
        var xhr = this;
        var t0 = performance.now();
        var oryg = xhr.onreadystatechange;
        document.addEventListener('keydown', naKlawisz, true);
        xhr.onreadystatechange = function () {
          if (xhr.readyState !== 4 || typeof oryg !== 'function') {
            return typeof oryg === 'function' ? oryg.apply(this, arguments) : undefined;
          }
          var args = arguments;
          var tOdp = performance.now();
          var wstaw = function () {
            if (document.getElementById('wizhist_wizyty') !== dla.lista || kluczWizyty() !== dla.klucz) {
              document.removeEventListener('keydown', naKlawisz, true);
              emit(dla.nr, 'odrzucono — w międzyczasie otwarto inną wizytę');
              return;
            }
            if (xhr.status !== 200) {
              // Błąd w tle bez alertu Serum na DANE WIZYTY — przy wejściu w
              // zakładkę idzie zwykły „Filtruj” i wtedy Serum powie, co jest.
              document.removeEventListener('keydown', naKlawisz, true);
              emit(dla.nr, 'HTTP ' + xhr.status + ' po ' + ((tOdp - t0) / 1000).toFixed(1) + ' s — bez komunikatu');
              return;
            }
            var teraz = performance.now();
            if (teraz - ostatniKlawisz < 1000 && teraz - tOdp < 120000 && !zakladkaWidoczna()) {
              setTimeout(wstaw, 300);
              return;
            }
            document.removeEventListener('keydown', naKlawisz, true);
            var tw = performance.now();
            var blad = '';
            try { oryg.apply(xhr, args); } catch (e) { blad = ', wyjątek callbacku: ' + (e && e.message || e); }
            var dl = 0;
            try { dl = (xhr.responseText || '').length; } catch (e) {}
            emit(dla.nr, 'wstawiono po ' + ((tOdp - t0) / 1000).toFixed(1) + ' s, ' + dl + ' zn., wstawienie ' +
              (performance.now() - tw).toFixed(0) + ' ms' +
              (tw - tOdp > 50 ? ', odroczone o ' + ((tw - tOdp) / 1000).toFixed(1) + ' s (pisanie)' : '') + blad);
          };
          wstaw();
        };
      }
      return send.apply(this, arguments);
    };
    window.__serumUiHistoriaWTle = function () {
      if (typeof window.wizhist_f_zastosuj_filtr !== 'function') return 'brak wizhist_f_zastosuj_filtr';
      nr++;
      zadanie = { lista: document.getElementById('wizhist_wizyty'), klucz: kluczWizyty(), nr: nr };
      podpiety = false;
      try {
        window.wizhist_f_zastosuj_filtr(undefined, '', 'N');
      } catch (e) {
        return 'wyjątek: ' + (e && e.message || e);
      } finally {
        zadanie = null;
      }
      return (podpiety ? 'OK ' : 'bez strażnika ') + nr;
    };
  }

  wstrzyknijDoStrony(historiaWTleStronie);

  // =====================================================================
  // MODUŁ: przyklejone nagłówki tabel Serum (jquery.fixedtableheader)
  // Dane serum-diag 1.2 (28.10–02.11, próbki co 5 min): wtyczka przy każdym
  // wywołaniu dokłada do <body> kopię nagłówka oraz po jednym handlerze
  // window.scroll i window.resize, a niczego nie usuwa. Serum woła ją na każdej
  // nowo narysowanej tabeli .przyklej/.przyklej_dwa (potem klasa .przyklejone),
  // stare tabele wypadają z dokumentu, a ich kopie i handlery zostają: 29.10
  // było ich 1010. Koszt przewijania rośnie liniowo, o 0,035 ms na handler na
  // zdarzenie (regresja z 217 próbek, odchylenie 1 ms). Przy 1000 kopiach
  // jedno zdarzenie scroll trwało 31–38 ms, czyli prawie każde dłużej niż
  // klatka. Handlery trzymają też w pamięci całe stare tabele, a 1000 kopii
  // w body to dodatkowe ~17 tys. elementów (dawniej także w przelocie tabeleStrony).
  // Kod wtyczki ze strony (serum_diag_kod_v1, jQuery 1.12.1): dla tabeli poza
  // dokumentem offset() i height() dają 0, więc jej handler scroll tylko chowa
  // kopię. Usunięcie kopii razem z handlerami niczego na ekranie nie zmienia.
  // Opakowanie zapamiętuje, co dołożyło dane wywołanie (nowe kopie w body,
  // nowe handlery okna). Przed kolejnym wywołaniem usuwa wpisy, których tabele
  // są już poza dokumentem albo właśnie są przyklejane drugi raz. Bez timerów
  // i obserwatorów: sprzątanie idzie wtedy, gdy Serum i tak rysuje tabelę.
  function naglowkiStronie() {
    if (window.__serumUiNaglowki) return;
    var J = null;
    var wpisy = [];
    var st = { wywolan: 0, kopii: 0, usunieto: 0, duble: 0, podmian: 0, ms: 0, maxMs: 0, podpiete: '', blad: '' };
    var RE_KOPIA = /^fixedtableheader\d+$/;
    function handlery(typ) {
      var ev = J._data(window, 'events');
      return ev && ev[typ] ? ev[typ] : null;
    }
    function dolozone(lista, od) {
      var out = [];
      for (var i = od; lista && i < lista.length; i++) out.push(lista[i].handler);
      return out;
    }
    function sprzataj(tabele) {
      var zostaw = [];
      for (var i = 0; i < wpisy.length; i++) {
        var w = wpisy[i], zywa = false, dubel = false, k;
        for (k = 0; k < w.tabele.length; k++) {
          if (tabele.indexOf(w.tabele[k]) >= 0) dubel = true;
          else if (w.tabele[k].isConnected) { zywa = true; break; }
        }
        if (zywa) { zostaw.push(w); continue; }
        for (k = 0; k < w.scroll.length; k++) J(window).off('scroll', w.scroll[k]);
        for (k = 0; k < w.resize.length; k++) J(window).off('resize', w.resize[k]);
        J(w.kopie).remove();
        st.usunieto += w.kopie.length;
        if (dubel) st.duble += w.kopie.length;
      }
      wpisy = zostaw;
    }
    function opakuj(oryg) {
      var f = function () {
        var t0 = performance.now();
        var tabele = [];
        for (var i = 0; i < this.length; i++) tabele.push(this[i]);
        try { sprzataj(tabele); } catch (e) { st.blad = String(e && e.message || e); }
        var s = handlery('scroll'), r = handlery('resize');
        var ns = s ? s.length : 0, nr = r ? r.length : 0;
        var body = document.body;
        var ostatni = body ? body.lastChild : null;
        var t1 = performance.now();
        var wynik = oryg.apply(this, arguments);
        var t2 = performance.now();
        try {
          var wpis = { tabele: tabele, kopie: [], scroll: dolozone(handlery('scroll'), ns), resize: dolozone(handlery('resize'), nr) };
          for (var n = ostatni ? ostatni.nextSibling : body && body.firstChild; n; n = n.nextSibling) {
            if (n.nodeType === 1 && n.tagName === 'TABLE' && RE_KOPIA.test(n.id)) wpis.kopie.push(n);
          }
          if (wpis.kopie.length || wpis.scroll.length || wpis.resize.length) {
            wpisy.push(wpis);
            st.kopii += wpis.kopie.length;
          }
        } catch (e) { st.blad = String(e && e.message || e); }
        var ms = (t1 - t0) + (performance.now() - t2);
        st.wywolan++;
        st.ms += ms;
        if (ms > st.maxMs) st.maxMs = ms;
        return wynik;
      };
      f.__serumUi = true;
      return f;
    }
    // Akcesor zamiast zwykłego pola: gdyby Serum wczytało skrypt wtyczki
    // drugi raz, przypisanie jQuery.fn.fixedtableheader = … też zostanie
    // opakowane.
    function podepnij() {
      var j = window.jQ;
      if (J || !j || !j.fn || typeof j.fn.fixedtableheader !== 'function' || typeof j._data !== 'function') return;
      J = j;
      var biezaca = opakuj(j.fn.fixedtableheader);
      try {
        Object.defineProperty(j.fn, 'fixedtableheader', {
          configurable: true,
          enumerable: true,
          get: function () { return biezaca; },
          set: function (v) {
            st.podmian++;
            biezaca = typeof v === 'function' && !v.__serumUi ? opakuj(v) : v;
          },
        });
      } catch (e) {
        j.fn.fixedtableheader = biezaca;
      }
      st.podpiete = new Date().toLocaleTimeString('pl-PL');
    }
    podepnij();
    if (!J) {
      document.addEventListener('DOMContentLoaded', podepnij);
      window.addEventListener('load', podepnij);
    }
    // Podsumowanie do logu debug (buildLogText) — tylko na żądanie.
    window.__serumUiNaglowki = function () {
      podepnij();
      if (!J) return 'wtyczki nie ma na tej stronie (jQ.fn.fixedtableheader)';
      var kopiiPod = 0;
      for (var i = 0; i < wpisy.length; i++) kopiiPod += wpisy[i].kopie.length;
      var wBody = 0;
      for (var n = document.body ? document.body.firstChild : null; n; n = n.nextSibling) {
        if (n.nodeType === 1 && n.tagName === 'TABLE' && RE_KOPIA.test(n.id)) wBody++;
      }
      var s = handlery('scroll');
      return 'podpięte ' + st.podpiete + ', wywołań ' + st.wywolan + ', kopii dołożonych ' + st.kopii +
        ', usuniętych ' + st.usunieto + ' (w tym przyklejonych drugi raz: ' + st.duble + '); teraz kopii w body ' + wBody +
        ' (pod kontrolą ' + kopiiPod + '), handlerów scroll okna ' + (s ? s.length : 0) +
        '; czas opakowania ' + st.ms.toFixed(1) + ' ms (max ' + st.maxMs.toFixed(1) + ' ms)' +
        (st.podmian ? '; wtyczka wczytana ponownie ' + st.podmian + '×' : '') +
        (st.blad ? '; BŁĄD: ' + st.blad : '');
    };
  }

  wstrzyknijDoStrony(naglowkiStronie);

  function naglowkiPodsumowanie() {
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    try { return String(uw.__serumUiNaglowki?.() ?? 'brak kodu strony'); }
    catch (e) { return 'wyjątek: ' + (e?.message || e); }
  }

  // Limit na wypadek zawieszonego zapytania (zdarzenie ze strony nie przyszło).
  const HISTORIA_TLO_LIMIT_MS = 180_000;

  let historiaLista = null;        // #wizhist_wizyty, którego dotyczy stan poniżej
  let historiaKlucz = '';          // idpacjenta|idkontaktu tej listy
  let historiaFiltrBtn = null;
  let historiaFiltrDone = false;   // lista zamówiona (w tle albo klikiem Filtruj)
  let historiaRozwinDone = false;
  let historiaTloOd = 0;           // start wczytywania w tle; 0 = nic nie wisi
  let historiaTloNr = 0;           // numer zapytania w tle (zdarzenia ze strony)
  let historiaTloNieudane = false; // dla tej listy już tylko klik „Filtruj”
  let historiaTloWylaczone = false; // strażnik się nie podpiął — do końca sesji stara ścieżka
  let historiaToastPokazany = false;

  function findHistoriaFiltrButton() {
    // Dopasowanie po fragmencie href (konkretna funkcja JS strony) jest dużo
    // pewniejsze niż po samym tekście „Filtruj” — na stronie może być kilka
    // przycisków o tej samej etykiecie w różnych zakładkach/panelach.
    return document.querySelector('a[href*="wizhist_f_zastosuj_filtr"]');
  }

  function findHistoriaRozwinButton() {
    // Dopasowanie po href (wize_hist_zwin('1')) zamiast po tekście — pewniejsze
    // i odróżnia „Rozwiń wszystkie” od sąsiedniego „Zwiń wszystkie”.
    return document.querySelector('a[href*="wize_hist_zwin(\'1\'"]');
  }

  function kluczWizytyHistorii() {
    return (document.getElementById('wizhist_hid_idpacjenta')?.value || '') + '|' +
      (document.getElementById('wizhist_hid_idkontaktu')?.value || '');
  }

  // Te same pola, których Serum wymaga przed wejściem w zakładkę HISTORIA
  // (wize_f_zmien_typ_wizyty: „Proszę wybrać komórkę, pacjenta i personel.”).
  function wizytaGotowaDoHistorii() {
    if (!document.getElementById('wizhist_hid_idpacjenta')?.value) return false;
    if (document.getElementById('wize_zakladka_historia')?.getAttribute('pobieram') === 'T') return false;
    for (const id of ['wiz_e_pacjent_w', 'wiz_e_personel_w', 'wize_komorka_w']) {
      if (!document.getElementById(id)?.value) return false;
    }
    return true;
  }

  document.addEventListener('serum-historia-tlo', (e) => {
    const [nr, tekst] = String(e.detail || '').split('\t');
    const tej = Number(nr) === historiaTloNr && historiaTloOd > 0;
    dbg('modHistoriaWizytFiltr: tło — ' + tekst + (tej ? '' : ' (inna lista — bez zmian)'));
    podgladTlo('historia w tle: ' + tekst.split(',')[0]);
    if (!tej) return;
    historiaTloOd = 0;
    if (!/^wstawiono/.test(tekst)) {
      // Lista nie przyszła — przy wejściu w zakładkę zwykły klik „Filtruj”.
      historiaTloNieudane = true;
      historiaFiltrDone = false;
    }
    scheduleUi();
  });

  function modHistoriaWizytFiltr() {
    const lista = document.getElementById('wizhist_wizyty');
    if (!lista) {
      historiaLista = null;
      return;
    }
    const klucz = kluczWizytyHistorii();
    if (lista !== historiaLista || klucz !== historiaKlucz) {
      historiaLista = lista;
      historiaKlucz = klucz;
      historiaFiltrBtn = null;
      historiaFiltrDone = false;
      historiaRozwinDone = false;
      historiaTloOd = 0;
      historiaTloNr = 0;
      historiaTloNieudane = false;
      historiaToastPokazany = false;
      if (lista.firstChild) {
        // Lista już wypełniona, zanim ją zobaczyliśmy — nie nasza, nie ruszamy
        // (mogła być ręcznie przefiltrowana albo zwinięta).
        historiaFiltrDone = true;
        historiaRozwinDone = true;
        return;
      }
    }
    if (historiaRozwinDone) return;

    if (!lista.firstChild) {
      if (historiaTloOd) {
        if (Date.now() - historiaTloOd > HISTORIA_TLO_LIMIT_MS) {
          dbg('modHistoriaWizytFiltr: brak listy z tła po ' + (HISTORIA_TLO_LIMIT_MS / 1000) + ' s — przy wejściu zwykły „Filtruj”');
          historiaTloOd = 0;
          historiaTloNieudane = true;
          historiaFiltrDone = false;
        } else {
          if (!historiaToastPokazany) {
            if (!historiaFiltrBtn?.isConnected) historiaFiltrBtn = findHistoriaFiltrButton();
            if (isOverlayElementVisible(historiaFiltrBtn)) {
              historiaToastPokazany = true;
              showToast('Historia wizyt wczytuje się w tle (' + Math.round((Date.now() - historiaTloOd) / 1000) + ' s)…', { durationMs: 4000 });
            }
          }
          return;
        }
      }
      if (historiaFiltrDone) return; // kliknięty „Filtruj” — czekamy na listę

      if (!historiaFiltrBtn?.isConnected) historiaFiltrBtn = findHistoriaFiltrButton();
      const widoczny = isOverlayElementVisible(historiaFiltrBtn);
      if (!widoczny && !historiaTloNieudane && !historiaTloWylaczone && wizytaGotowaDoHistorii()) {
        const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        let wynik;
        try { wynik = uw.__serumUiHistoriaWTle?.() ?? 'brak kodu strony'; }
        catch (e) { wynik = 'wyjątek: ' + (e?.message || e); }
        const m = /^(OK|bez strażnika) (\d+)$/.exec(wynik);
        if (m) {
          // Zapytanie poszło — czekamy na listę (zdarzenie ze strony albo limit).
          historiaFiltrDone = true;
          historiaTloOd = Date.now();
          historiaTloNr = Number(m[2]);
          zaplanujTickZa(HISTORIA_TLO_LIMIT_MS + 1000);
        } else {
          historiaTloNieudane = true;
        }
        if (m?.[1] === 'bez strażnika') {
          // Zapytanie poszło innym torem (serum2?) i nic nie pilnuje, do
          // której wizyty trafi lista — do przeładowania stara ścieżka.
          historiaTloWylaczone = true;
          dbg('modHistoriaWizytFiltr: wczytywanie w tle bez strażnika odpowiedzi — wyłączone do przeładowania strony');
        } else {
          dbg('modHistoriaWizytFiltr: ' + (m ? 'wczytuję listę HISTORIA WIZYT w tle (bez przesłony)' : 'wczytywanie w tle — ' + wynik));
          if (m) podgladTlo('historia w tle: start');
        }
        return;
      }
      if (!widoczny) return;
      historiaFiltrDone = true;
      dbg('modHistoriaWizytFiltr: klik „Filtruj” po wejściu w zakładkę HISTORIA WIZYT');
      historiaFiltrBtn.click();
      return;
    }

    // Lista jest. Rozwijamy od razu, także w ukrytej zakładce (2 ms, bez układu).
    historiaRozwinDone = true;
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (typeof uw.wize_hist_zwin === 'function') {
      uw.wize_hist_zwin('1');
      dbg('modHistoriaWizytFiltr: „Rozwiń wszystkie” (wize_hist_zwin) po wczytaniu listy HISTORIA WIZYT');
      return;
    }
    const rozwinBtn = findHistoriaRozwinButton();
    if (rozwinBtn) {
      dbg('modHistoriaWizytFiltr: klik „Rozwiń wszystkie” po wczytaniu listy HISTORIA WIZYT');
      rozwinBtn.click();
    }
  }

  // Pole „Pacjent” z panelu Edycji wizyty. Dawniej obsługiwało też kopiowanie
  // PESEL-u dwuklikiem — funkcja usunięta w 3.93.0 (wbudowany dwuklik
  // przeglądarki wystarcza). Zostaje jako wykrywacz otwartego panelu wizyty,
  // patrz isEdycjaWizytyOpen().
  function findPacjentPeselField() {
    // ID bywa numerowane per instancja okna (np. wiz_e_pacjent_t_2), więc
    // dopasowujemy prefiks zamiast dokładnego identyfikatora.
    return document.querySelector('input[id^="wiz_e_pacjent_t"]');
  }

  function copyTextToClipboard(text) {
    // WAŻNE: żadnego `await` przed execCommand('copy')! Prawoklik → „Kopiuj”
    // (w pełni synchroniczna operacja przeglądarki) trafia do CopyQ, ale
    // dwuklik z await'em przed execCommand — nie. Firefox po jakimkolwiek
    // `await` w handlerze zdarzenia traci „prawdziwy gest użytkownika”, więc
    // execCommand('copy') wykonany PO await może już nie zapisywać naprawdę
    // do systemowego schowka (CLIPBOARD) — dlatego robimy to jako pierwszą,
    // w pełni synchroniczną operację.
    const el = document.createElement('textarea');
    el.id = 'serum-ui-clipboard-helper'; // patrz OWN_UI_IDS — nie ma wyzwalać ticka
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;';
    document.body.appendChild(el);
    el.focus({ preventScroll: true });
    el.select();

    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_) {
      // spróbuj pozostałych metod
    }
    el.remove();

    if (typeof GM_setClipboard === 'function') {
      try {
        GM_setClipboard(text);
        ok = true;
      } catch (_) {
        // brak dalszych opcji
      }
    }

    // Clipboard API jest asynchroniczne z natury — odpalamy je jako dodatkowe
    // wzmocnienie, ale nie czekamy na nie (żeby nie zrywać kontekstu gestu
    // użytkownika dla powyższych, ważniejszych metod).
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }

    return ok;
  }


  // --- LISTA WIZYT: klik w dane pacjenta → Edytuj ---

  const NON_CLICKABLE_COL_NAMES = ['akcja'];
  const colCache = new WeakMap();

  const rowStyle = document.createElement('style');
  rowStyle.textContent = 'td.serum-pacjent-hit { cursor: pointer; }' +
    ' #div_pole_historia_lista tr[onmouseover] { cursor: pointer; }' +
    ' #tab_zlecenia_lab tr.serum-lab-edytuj > td:not(.td_akcja) { cursor: pointer; }' +
    ' #wize_sekcja_ipom tr.serum-ipom-edytuj > td:not(.td_akcja) { cursor: pointer; }' +
    ' #ipomPrescriptedDrugs tr.serum-lek-swiezy:not(:hover) > td { background-color: rgba(76, 175, 80, 0.35) !important; }' +
    ' #ipomPrescriptedDrugs > tbody > tr > td { cursor: pointer; }' +
    ' #templateIPOM table.list > tbody > tr > td:not(:last-child) { cursor: pointer; }' +
    // Zaznaczony „Wybierz” (3.182): kolor wiersza samym CSS (:has + :checked) —
    // działa przy kliku w wiersz, w sam checkbox i po każdej zmianie Serum, bez
    // JS i bez ticka. Inwersja kolorów (invert(100%), zob. modIpomEtykieta):
    // na ekranie zielony #2e7d32, pod kursorem jaśniejszy #388e3c — także pod
    // kursorem, bo zaraz po kliku mysz nadal stoi nad wierszem. Wygrywa ze
    // „świeżym” (fioletowym na ekranie) wyższą specyficznością.
    ' #ipomPrescriptedDrugs > tbody > tr:has(.x-drugPrescriptedCheckbox:checked) > td { background-color: #d182cd !important; }' +
    ' #ipomPrescriptedDrugs > tbody > tr:has(.x-drugPrescriptedCheckbox:checked):hover > td { background-color: #c771c3 !important; }' +
    ' table.wiersz_niski > tbody > tr:has(> td > input[onclick^="f_poz_dodaj_dod_prod("]) > td { cursor: pointer; }' +
    // PRODUKTY DODATKOWE (3.192): zaznaczony checkbox koloruje wiersz tym samym
    // wzorcem i kolorami co „Wybierz” wyżej (na ekranie zielony). Także pozycje
    // zaznaczone i zablokowane przez Serum (disabled) — to też wybrane.
    ' table.wiersz_niski > tbody > tr:has(> td > input[onclick^="f_poz_dodaj_dod_prod("]:checked) > td { background-color: #d182cd !important; }' +
    ' table.wiersz_niski > tbody > tr:has(> td > input[onclick^="f_poz_dodaj_dod_prod("]:checked):hover > td { background-color: #c771c3 !important; }';
  document.documentElement.appendChild(rowStyle);

  // table.rows/tHead/tBodies to natywne, „gotowe” kolekcje przeglądarki —
  // dużo tańsze niż querySelector(All)('tr'/'tbody tr'), które za każdym
  // wywołaniem uruchamiają silnik selektorów CSS po całej tabeli. Te funkcje
  // wołane są na WSZYSTKICH tabelach na stronie, na każdym ticku, więc ta
  // różnica się sumuje.
  function tableBodyRows(table) {
    let rows = [];
    for (const tb of table.tBodies) rows = rows.length ? rows.concat([...tb.rows]) : [...tb.rows];
    return rows;
  }

  // Sama liczba wierszy — bez kopiowania ich do tablicy. isWizytyListTable
  // pyta o nią dla KAŻDEJ tabeli strony na każdym ticku.
  function tableBodyRowCount(table) {
    let n = 0;
    for (const tb of table.tBodies) n += tb.rows.length;
    return n;
  }

  // markPatientCells, jestListaWizytNaStronie i klik w komórkę pytają o to
  // samo (kandydat z tabeleStrony albo kliknięta tabela). Pamięć jest TRWAŁA (nie tylko na
  // tick), unieważniana podmianą wiersza nagłówka lub zmianą liczby wierszy —
  // ten sam problem co przy tabeli zleceń: .textContent nagłówka
  // tabeli-layoutu serializuje ogromne poddrzewo, a tabela-layout nigdy nie
  // stanie się listą wizyt. Liczba wierszy wchodzi do klucza, bo warunek
  // isWizytyListTableRaw odrzuca tabele puste — bez tego tabela, która dopiero
  // dostała wiersze, zostałaby na zawsze zapamiętana jako „nie lista wizyt”.
  const wizytyListTableCache = new WeakMap();

  function isWizytyListTable(table) {
    const headerRow = table.tHead?.rows[0] || table.rows[0];
    const wierszy = tableBodyRowCount(table);
    const zapamietane = wizytyListTableCache.get(table);
    if (zapamietane && zapamietane.headerRow === headerRow && zapamietane.wierszy === wierszy) {
      return zapamietane.wynik;
    }
    const wynik = isWizytyListTableRaw(table);
    wizytyListTableCache.set(table, { headerRow, wierszy, wynik });
    return wynik;
  }

  function isWizytyListTableRaw(table) {
    const headerRow = table.tHead?.rows[0] || table.rows[0];
    const h = (headerRow?.textContent || '').toLowerCase();
    if (h.includes('historia')) return false;
    if (tableBodyRowCount(table) < 1) return false;
    return h.includes('pacjent') && (h.includes('akcja') || h.includes('pesel') || h.includes('lp'));
  }

  function getPatientColumnIndices(table) {
    if (colCache.has(table)) return colCache.get(table);

    const headerRow = table.querySelector('thead tr') || table.querySelector('tr');
    if (!headerRow) return new Set();

    const excluded = new Set();
    for (const cell of headerRow.cells) {
      const h = normLabel(cell.textContent).toLowerCase().replace(/:$/, '');
      if (NON_CLICKABLE_COL_NAMES.some((n) => h === n || h.startsWith(n))) {
        excluded.add(cell.cellIndex);
      }
    }

    const indices = new Set();
    for (let i = 0; i < headerRow.cells.length; i++) {
      if (!excluded.has(i)) indices.add(i);
    }

    if (indices.size) colCache.set(table, indices);
    return indices;
  }

  function findEditButton(row) {
    for (const el of row.querySelectorAll('button, a, input[type="button"], input[type="submit"]')) {
      if (normLabel(el.textContent || el.value) === 'Edytuj') return el;
    }
    for (const el of row.querySelectorAll('span, div')) {
      if (el.children.length > 0) continue;
      if (normLabel(el.textContent) === 'Edytuj') return el;
    }
    return null;
  }

  // table -> { firstRow, count } z OSTATNIEGO przebiegu, który faktycznie
  // oznaczał komórki. Jeśli od poprzedniego ticka liczba wierszy w tbody się
  // nie zmieniła I pierwszy wiersz to wciąż TEN SAM węzeł DOM (Serum przy
  // zmianie strony/filtra zwykle podmienia całą zawartość tbody nowymi
  // węzłami, więc identyczność referencji wystarczająco pewnie wykrywa realną
  // zmianę) — wiersze na pewno nie zmieniły się od poprzedniego oznaczania i
  // można pominąć drogie skanowanie „Edytuj” w każdym z nich. Bez tego
  // markPatientCells przeliczał WSZYSTKO od zera na KAŻDYM ticku, także wtedy,
  // gdy tick wywołało coś zupełnie niezwiązanego (np. pisanie w innym polu).
  const patientCellsCache = new WeakMap();

  function markPatientCells() {
    for (const table of tabeleStrony().wizyty) {
      const rows = tableBodyRows(table);
      const cached = patientCellsCache.get(table);
      if (cached && cached.firstRow === rows[0] && cached.count === rows.length) continue;
      patientCellsCache.set(table, { firstRow: rows[0], count: rows.length });

      const cols = getPatientColumnIndices(table);
      for (const row of rows) {
        if (!findEditButton(row)) continue;
        for (const cell of row.cells) {
          if (cols.has(cell.cellIndex)) cell.classList.add('serum-pacjent-hit');
          else cell.classList.remove('serum-pacjent-hit');
        }
      }
    }
  }

  function isEdycjaWizytyOpen() {
    return !!findPacjentPeselField();
  }

  document.addEventListener('click', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('button, a, input, select, textarea, label, [role="button"]')) return;

    const cell = event.target.closest('td.serum-pacjent-hit');
    if (!cell) return;

    if (isEdycjaWizytyOpen()) return;

    const row = cell.closest('tbody tr');
    const table = row?.closest('table');
    if (!table || !isWizytyListTable(table)) return;

    const cols = getPatientColumnIndices(table);
    if (!cols.has(cell.cellIndex)) return;

    const editBtn = findEditButton(row);
    if (!editBtn) return;

    event.preventDefault();
    event.stopPropagation();
    dbg('klik wiersz->Edytuj: kolumna=' + cell.cellIndex);
    editBtn.click();
  }, true);

  // --- HISTORIA POLA (np. „HISTORIA (ROZPOZNANIE OPISOWE)”): klik w wiersz → Wstaw ---
  //   <div id="div_pole_historia_lista"><table class="wiersz"><tbody>
  //     <tr class="tr_nieparzysty" onmouseover="jQ(this).addClass('przerwa_over')" …>
  //       … <td class="td_akcja"><div class="fourBtnHolder"><span>
  //         <a href="javascript:wiz_f_pole_historia_wstaw('rozpoznanieopis', 620025608)">Wstaw</a>
  // Jedno nasłuchiwanie kliknięć na dokumencie — zero pracy na tickach.
  // Zaznaczanie tekstu myszą (przeciągnięcie) nie wstawia.
  document.addEventListener('click', (event) => {
    if (event.button !== 0) return;
    const t = event.target;
    if (!(t instanceof Element)) return;
    if (t.closest('a, button, input, select, textarea, label')) return;
    const row = t.closest('#div_pole_historia_lista tr');
    if (!row) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && row.contains(sel.anchorNode)) return;
    let wstaw = null;
    for (const a of row.querySelectorAll('td.td_akcja a')) {
      if (normLabel(a.textContent) === 'Wstaw') { wstaw = a; break; }
    }
    if (!wstaw) return;
    event.preventDefault();
    event.stopPropagation();
    dbg('historia pola: klik wiersz → Wstaw (' + (wstaw.getAttribute('href') || '').slice(11, 80) + ')');
    wstaw.click();
  }, true);

  // --- LABORATORIUM (lista zleceń): klik w wiersz → Edytuj ---
  // Dane: lab-wiersz-diag 18.11.2026 (~/serum-audyt/lab-wiersz-diag.js, 30 min pracy):
  //   <table id="tab_zlecenia_lab" data-formatka_div="sekcja_laboratorium"><tbody>
  //     <tr id="tr_zlecenie_<id>" class="tr_parzysty tr_zlecenie" data-ile_wynikow_badan="0">
  //       <td>…</td> ×19 (tekst, span[title] z dymkiem, h3 statusu — bez linków i onclick)
  //       <td class="td_akcja"><div class="fourBtnHolder">
  //         <span><a href="javascript:f_szczegoly_zlecenia(…)">Pokaż</a></span>
  //         <span><a … onclick="f_dodaj_do_wizyty(…)">Dołącz<input type="checkbox" …></a></span>
  //         <span><a href="javascript:f_js_lab_zlecenie('189',<id>,<id2>,'wizyty_nowe');">Edytuj</a></span> …
  //         </div><span class="showInfo" onclick="…">+</span><span class="userInfoBox">…Usuń…</span></td>
  // „Edytuj” (f_js_lab_zlecenie) mają tylko niewysłane zlecenia; wysłane mają
  // w tym miejscu „Wyniki” albo nic — żaden inny link wiersza nie woła tej
  // funkcji, więc rozpoznanie po href jest dokładne (bez czytania tekstu).
  // Serum NIE zmienia wierszy na miejscu: po Zapisz/Dodaj/zamknięciu wizyty
  // podmienia CAŁĄ tabelę (czasem z div#div_lista_zlecen), więc każdą tabelę
  // wystarczy oznaczyć raz — liczba wierszy w kluczu to tylko bezpiecznik.
  // Tabel o tym id bywa kilka naraz (wizyta + okno podsumowania pacjenta,
  // zrzut 03.11; Serum samo szuka ich przez table[id=tab_zlecenia_lab]).
  // Na wierszu i komórkach Serum nie podpina zdarzeń; na document ma tylko
  // chowanie dymków i menu — dlatego bez stopPropagation (dymek ma zniknąć).
  // Nasłuch mouseover z 3.150 zastąpiony oznaczaniem w ticku (pomiar w Serum:
  // 57 zdarzeń/min po 0,44 µs — mało, ale to był jedyny stały koszt funkcji).
  // Koszt kroku: Serum działa w trybie quirks (compatMode BackCompat w zrzutach
  // serum-diag), a w nim Firefox NIE używa indeksu id w querySelector(All)('#id')
  // — przechodzi cały dokument: 18 / 184 / 780–1280 µs przy 2 / 20 / 60 tys.
  // węzłów (~/serum-audyt/test-ipom/bench-quirks-listy.html). 3.151–3.154 płaciły
  // to na każdym ticku; pomiar „0,4 µs” z 18.11 był na stronie testowej
  // w trybie standardowym. Teraz jedna żywa lista klas wierszy z całego
  // dokumentu (≤0,23 µs także po mutacjach) i ocena każdego wiersza raz —
  // Serum nie zmienia wierszy na miejscu, więc nowy wiersz = nowy węzeł.
  // Duplikaty tabel (wizyta, podsumowanie) obsłużone same: liczą się wiersze.
  const LAB_WIERSZ = '#tab_zlecenia_lab tr.tr_zlecenie';
  const LAB_EDYTUJ = 'td.td_akcja a[href^="javascript:f_js_lab_zlecenie("]';
  const labWiersze = document.getElementsByClassName('tr_zlecenie');
  const labOcenione = new WeakSet();

  function modLabWierszEdytuj() {
    for (const r of labWiersze) {
      if (labOcenione.has(r)) continue;
      labOcenione.add(r);
      // klasa na TR to szum dla obserwatora (isNoiseMutation) — nie wywoła ticka
      if (r.closest('#tab_zlecenia_lab') && r.querySelector(LAB_EDYTUJ)) r.classList.add('serum-lab-edytuj');
    }
  }

  document.addEventListener('click', (event) => {
    if (event.button !== 0 || event.detail > 1) return;
    const t = event.target;
    if (!(t instanceof Element)) return;
    const row = t.closest(LAB_WIERSZ);
    if (!row) return;
    const klikalny = t.closest('a, button, input, select, textarea, label, [onclick], td.td_akcja');
    if (klikalny && row.contains(klikalny)) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && row.contains(sel.anchorNode)) return;
    const edytuj = row.querySelector(LAB_EDYTUJ);
    if (!edytuj) return;
    dbg('laboratorium: klik wiersz → Edytuj (' + row.id + ')');
    edytuj.click();
  }, true);

  // --- IPOM (lista w zakładce IPOM wizyty): klik w wiersz → Edytuj ---
  // Dane: ipom-wiersz-diag 19.11.2026 (serum-audyt: dane/serum-ipom-wiersz-diag-2026-11-19-08-54-16.txt):
  //   <div id="wize_sekcja_ipom" class="wiznow_div_sekcja">
  //     <table class="pas_naw">… a#ipom_akcja „Dodaj” …</table>
  //     <div id="div_lista_dane"><input type="hidden" id="hid_czy_regulamin">
  //       <table class="wiersz serum2body"><tbody>
  //         <tr class="tr_naglowek"><th>Lp.</th>…<th>Akcja</th></tr>
  //         <tr class="tr_nieparzysty"><td>…</td> ×6 (sam tekst, bez linków i onclick)
  //           <td class="td_akcja"><div class="fourBtnHolder">
  //             <span><a style="…" onclick="f_dodaj_ipom(<id>,'N', 'I','N');">Edytuj</a></span>
  //             <span><a style="…" onclick="f_dodaj_ipom(<id>,'N', 'I','T');">Podgląd</a></span>
  //             <span><a style="…" onclick="f_dodaj_ipom('','N', 'I','N',<id>);">Kopiuj</a></span>
  //             [<span><a onclick="f_pokaz_eDokumentCDA(…);f_stop_bubble(event);">eDokument</a></span>] (wysłany)
  //           </div><span class="showInfo" onclick="…">+</span>
  //           <span class="userInfoBox">Wstaw + Status/Anuluj (wysłany) albo Usuń (niepodpisany)</span></td>
  // f_dodaj_ipom(IPOMId, czy_nowy, typ, czy_podglad = "N", kopia_id): Edytuj,
  // Podgląd i Kopiuj różnią się tylko końcem wywołania — 'N'); / 'T'); / <id>);
  // — więc „Edytuj” rozpoznaje sam atrybut, bez czytania tekstu. Linki nie mają
  // href; a.click() i tak uruchamia onclick (jak klik myszą: Serum przy tym
  // samo zapisuje wizytę roboczo — f_wiz_zapisz_robocze w f_dodaj_ipom).
  // Oba rodzaje wierszy w zrzucie (wysłany, niepodpisany) mają „Edytuj”;
  // wiersz bez niego (np. anulowany — niewidziany) zostaje bez kursora i bez akcji.
  // Serum podmienia CAŁY div#div_lista_dane (razem z table.pas_naw) po Zapisz,
  // Usuń i wejściu w zakładkę; Edytuj/Podgląd/„+” listy nie przebudowują
  // („+” dokleja tylko wierszowi klasę activeRow — szum dla obserwatora).
  // div#div_lista_dane był jeden w DOM, ale nazwa jest ogólna — bierzemy tylko
  // dziecko sekcji IPOM (2 dzieci, bez selektora). Na wierszu i komórkach brak
  // zdarzeń; na document tylko chowanie dymków i menu — bez stopPropagation.
  const IPOM_WIERSZ = '#wize_sekcja_ipom > #div_lista_dane tr';
  const IPOM_EDYTUJ = 'td.td_akcja a[onclick^="f_dodaj_ipom("][onclick$="\'N\');"]';
  const ipomListyOznaczone = new WeakMap(); // tabela → liczba wierszy przy oznaczaniu

  function modIpomWierszEdytuj() {
    const sekcja = document.getElementById('wize_sekcja_ipom');
    if (!sekcja) return;
    let div = null;
    for (const c of sekcja.children) if (c.id === 'div_lista_dane') { div = c; break; }
    const tabela = div ? div.getElementsByTagName('table')[0] : null;
    if (!tabela || ipomListyOznaczone.get(tabela) === tabela.rows.length) return;
    ipomListyOznaczone.set(tabela, tabela.rows.length);
    // klasa na TR to szum dla obserwatora (isNoiseMutation) — nie wywoła ticka
    for (const r of tabela.rows) r.classList.toggle('serum-ipom-edytuj', !!r.querySelector(IPOM_EDYTUJ));
  }

  document.addEventListener('click', (event) => {
    if (event.button !== 0 || event.detail > 1) return;
    const t = event.target;
    if (!(t instanceof Element)) return;
    const row = t.closest(IPOM_WIERSZ);
    if (!row) return;
    const klikalny = t.closest('a, button, input, select, textarea, label, [onclick], td.td_akcja');
    if (klikalny && row.contains(klikalny)) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && row.contains(sel.anchorNode)) return;
    const edytuj = row.querySelector(IPOM_EDYTUJ);
    if (!edytuj) return;
    dbg('IPOM: klik wiersz → Edytuj');
    edytuj.click();
  }, true);

  // --- POMIARY (antropometria): „Skopiuj ostatnie” obok „Zwiń wszystkie” ---
  //
  // Zrzuty 17.12.2026 (~/serum-audyt/pomiary-zrzut.js, pomiary-wg-daty-zrzut.js, struktura/pomiary.md):
  // sekcja div#div_ant_sekcja_pomiary w oknie _uf_przegladarkaN; pasek to wiersz tabeli
  // (td „Pomiary” | td Historia zmian | td „Wstaw do wizyty” | td a#a_ant_rozwin_zwin_pomiary).
  // Niżej „Pomiary wg daty”: table#tab_ant_pomiary_wg_daty.wiersz_niski, nagłówek tr.tr_naglowek
  // (Lp. | Data pomiaru „dd-mm-rrrr” | Wzrost | … | Akcja), wiersze od najnowszego; „Wstaw” =
  // a[data-dane_wzrost…data-dane_obwod_bioder][onclick="javascript:f_ant_wstaw_historia_data(jQ(this));"]
  // — Serum wpisuje naraz wszystkie niepuste wartości z tej daty (f_przenies_wartoscz_historii
  // po kolei; ciśnienie dzielone, BMI liczone samo).
  // Serumowe „Wstaw do wizyty” robi co innego: dopisuje tekst „Antropometria…” do badania.
  // Klik = kliknięcie „Wstaw” w wierszu z najnowszą datą tej tabeli (3.193 klikało „Wstaw”
  // w każdej tabeli pomiaru osobno; 3.194 na prośbę użytkownika: jak dolny przycisk wg daty).
  const POMIARY_BTN_ID = 'serum-ui-pomiary-kopiuj';

  function modPomiaryKopiuj() {
    const zwin = document.getElementById('a_ant_rozwin_zwin_pomiary');
    const td = zwin && zwin.parentElement;
    if (!td || td.tagName !== 'TD') return;
    const nast = td.nextElementSibling;
    if (nast && nast.id === POMIARY_BTN_ID + '-td') return;
    const nowyTd = document.createElement('td');
    nowyTd.id = POMIARY_BTN_ID + '-td';
    nowyTd.style.paddingLeft = '3px';
    const a = document.createElement('a');
    a.id = POMIARY_BTN_ID;
    a.className = zwin.className; // a_akc a_akc_wiecej — wygląd jak sąsiednie przyciski
    a.style.cursor = 'pointer';
    a.textContent = 'Skopiuj ostatnie';
    a.addEventListener('click', (e) => {
      e.preventDefault();
      wstawOstatniePomiary(a);
    });
    nowyTd.appendChild(a);
    td.after(nowyTd);
  }

  // „dd-mm-rrrr” (opcjonalnie „ gg:mm”) → liczba do porównania (najnowsza = największa); -1 gdy nie data.
  function dataPomiaru(t) {
    const m = /^(\d{2})-(\d{2})-(\d{4})(?: (\d{2}):(\d{2}))?$/.exec((t || '').trim());
    return m ? +(m[3] + m[2] + m[1] + (m[4] || '00') + (m[5] || '00')) : -1;
  }

  function wstawOstatniePomiary(przycisk) {
    const tab = document.getElementById('tab_ant_pomiary_wg_daty');
    let wstaw = null, najData = -2, dataTxt = '';
    if (tab && tab.rows.length > 1) {
      let kolData = -1;
      const nag = tab.rows[0].cells;
      for (let i = 0; i < nag.length; i++) if (nag[i].textContent.trim() === 'Data pomiaru') kolData = i;
      for (let r = 1; r < tab.rows.length; r++) {
        const row = tab.rows[r];
        let a = null;
        for (const x of row.getElementsByTagName('a')) {
          if (x.textContent.trim() === 'Wstaw' && /f_ant_wstaw_historia_data\(/.test(x.getAttribute('onclick') || '')) { a = x; break; }
        }
        if (!a) continue;
        const txt = kolData >= 0 && row.cells[kolData] ? row.cells[kolData].textContent.trim() : '';
        const d = dataPomiaru(txt);
        if (d > najData) { najData = d; wstaw = a; dataTxt = txt; } // równe daty: zostaje pierwszy (Serum: najnowszy na górze)
      }
    }
    if (!wstaw) {
      dbg('modPomiaryKopiuj: brak „Wstaw” w #tab_ant_pomiary_wg_daty (' + (tab ? tab.rows.length + ' wierszy' : 'brak tabeli') + ')');
      showToast('Brak pomiarów wg daty do wstawienia', { anchorRect: przycisk.getBoundingClientRect(), durationMs: 3000, tlo: '#b26a00' });
      return;
    }
    wstaw.click();
    dbg('modPomiaryKopiuj: Wstaw z „Pomiary wg daty” ' + (najData > 0 ? dataTxt.replace(/^\d{2}-/, 'DD-') : '(bez daty)'));
    showToast('Wstawiono pomiary z ' + dataTxt, { anchorRect: przycisk.getBoundingClientRect(), durationMs: 2500 });
  }

  // --- ANTROPOMETRIA: szacowany „Obwód talii” ze wzrostu, masy, płci i wieku ---
  //
  // Wzór: Bozeman i in., BMC Med Res Methodol 2012;12:115 (NHANES 2001–02, dorośli, BMI ≤ 40),
  // bez składników dla grup etnicznych:
  //   M: 22,61306 + 2,520738·BMI + 0,1583812·wiek
  //   K: 28,81919 + 2,218007·BMI, a od 35 lat jeszcze − 3,688953 + 0,125975·wiek
  // Połowa osób mieści się w ok. ±3 cm (M) i ±4 cm (K) od wyniku — to szacunek, nie pomiar,
  // dlatego obok pola jest znacznik „szacunek”, dopóki wartość nie zostanie zmieniona ręcznie.
  // Płeć i wiek: PESEL z #wiz_e_pacjent_t (wiz_f_wstaw_pacjenci wpisuje tam „pesel”), tylko gdy
  // okno dotyczy pacjenta z otwartej wizyty (id w onclick f_ant_wstaw_ostatnie = #wiz_e_pacjent_w).
  // Wartość wpisana ręcznie lub wstawiona z historii nigdy nie jest nadpisywana.
  const TALIA_ZNACZNIK_ID = 'serum-ui-talia-szacunek';

  // PESEL → { plec: 'M'|'K', wiek } albo null (zła długość, data lub suma kontrolna).
  function daneZPeselu(pesel, dzis) {
    if (!/^\d{11}$/.test(pesel)) return null;
    const c = pesel.split('').map(Number); // nie Array.from(x, fn): Prototype.js gubi fn
    const wagi = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
    let suma = 0;
    for (let i = 0; i < 10; i++) suma += c[i] * wagi[i];
    if ((10 - (suma % 10)) % 10 !== c[10]) return null;
    const mm = c[2] * 10 + c[3];
    const rok = [1900, 2000, 2100, 2200, 1800][Math.floor(mm / 20)] + c[0] * 10 + c[1];
    const mies = mm % 20;
    const dzien = c[4] * 10 + c[5];
    if (mies < 1 || mies > 12 || dzien < 1 || dzien > 31) return null;
    let wiek = dzis.getFullYear() - rok;
    if (dzis.getMonth() + 1 < mies || (dzis.getMonth() + 1 === mies && dzis.getDate() < dzien)) wiek--;
    return { plec: c[9] % 2 ? 'M' : 'K', wiek };
  }

  function szacujTalie(plec, wiek, bmi) {
    if (plec === 'M') return Math.round(22.61306 + 2.520738 * bmi + 0.1583812 * wiek);
    return Math.round(28.81919 + 2.218007 * bmi + (wiek >= 35 ? -3.688953 + 0.125975 * wiek : 0));
  }

  // Szacunek dla bieżących pól albo { powod } (bez danych pacjenta — trafia do logu).
  function taliaZFormularza() {
    const liczba = (id) => {
      const el = document.getElementById(id);
      const t = el ? el.value.trim().replace(',', '.') : '';
      return t ? Number(t) : NaN;
    };
    const wzrost = liczba('ogolne_wzrost_t');
    const masa = liczba('ogolne_masa_ciala_t');
    if (!(wzrost > 0 && masa > 0)) return { powod: '' }; // jeszcze nie wpisano obu
    const bmi = masa / (wzrost * wzrost) * 10000;
    if (wzrost < 120 || wzrost > 230 || bmi < 14 || bmi > 40) return { powod: 'wzrost/BMI poza zakresem wzoru' };
    const sekcja = document.getElementById('div_ant_sekcja_pomiary');
    const link = sekcja && sekcja.querySelector('a[onclick*="f_ant_wstaw_ostatnie("]');
    const m = link && /f_ant_wstaw_ostatnie\(\s*['"]?(\d+)/.exec(link.getAttribute('onclick'));
    const idWizyty = document.getElementById('wiz_e_pacjent_w');
    if (!m || !idWizyty || idWizyty.value.trim() !== m[1]) return { powod: 'okno nie należy do pacjenta z otwartej wizyty' };
    const polePesel = document.getElementById('wiz_e_pacjent_t');
    const pac = polePesel && daneZPeselu(polePesel.value.trim(), new Date());
    if (!pac) return { powod: 'brak poprawnego numeru PESEL (płeć nieznana)' };
    if (pac.wiek < 18) return { powod: 'wiek poniżej 18 lat' };
    return { talia: String(szacujTalie(pac.plec, pac.wiek, bmi)) };
  }

  function usunZnacznikTalii() {
    const z = document.getElementById(TALIA_ZNACZNIK_ID);
    if (z) z.remove();
  }

  function uzupelnijTalie(wTrakciePisania) {
    const pole = document.getElementById('ogolne_obwod_pasa_t');
    if (!pole) return;
    const znacznik = document.getElementById(TALIA_ZNACZNIK_ID);
    const nasza = !!znacznik && pole.value === znacznik.dataset.wartosc;
    if (znacznik && !nasza) znacznik.remove();
    if (pole.value.trim() && !nasza) return;
    const w = taliaZFormularza();
    if (w.powod && !wTrakciePisania) dbg('uzupelnijTalie: bez szacunku — ' + w.powod);
    const nowa = w.talia || '';
    if (pole.value !== nowa) {
      pole.value = nowa;
      pole.dispatchEvent(new Event('change', { bubbles: true })); // Serum: f_oblicz_whr
    }
    usunZnacznikTalii();
    if (!nowa) return;
    const z = document.createElement('span');
    z.id = TALIA_ZNACZNIK_ID;
    z.dataset.wartosc = nowa;
    z.textContent = ' ≈ szacunek, nie pomiar';
    z.style.cssText = 'color:#ff9800;margin-left:6px;';
    pole.parentElement.appendChild(z);
    if (!wTrakciePisania) dbg('uzupelnijTalie: wstawiono szacunek');
  }

  // Skasowanie starej wartości talii (3.205): szacunek po 0,5 s albo od razu przy wyjściu z pola.
  // Zwłoka, żeby przytrzymany Backspace go nie zjadł; w polu z fokusem szacunek jest zaznaczony,
  // więc wpisywana własna wartość go zastępuje. Skasowany sam szacunek nie wraca — pole może
  // zostać puste.
  let taliaTimer = 0;
  let taliaOdrzucona = false; // w tej edycji pola użytkownik ruszył szacunek

  // Nie tylko „change”: przeglądarka go nie wysyła, gdy wartość wróciła do tej z wejścia w pole.
  document.addEventListener('focusin', (e) => {
    if (e.target && e.target.id === 'ogolne_obwod_pasa_t') taliaOdrzucona = false;
  });

  function taliaPoSkasowaniu() {
    clearTimeout(taliaTimer);
    taliaTimer = 0;
    const pole = document.getElementById('ogolne_obwod_pasa_t');
    if (!pole || pole.value.trim()) return;
    uzupelnijTalie();
    if (pole.value && document.activeElement === pole) pole.select();
  }

  // „input” — szacunek od razu przy pisaniu, bez wychodzenia z pola (3.198); niedokończone
  // liczby („1”, „17”) odpadają na zakresach wzrostu/BMI. „change” zostaje dla wartości
  // zmienionych przez Serum (f_sprawdz_czy_liczba czyści błędne) i dla logu z powodem.
  document.addEventListener('change', (e) => {
    const id = e.target && e.target.id;
    if (id === 'ogolne_wzrost_t' || id === 'ogolne_masa_ciala_t') uzupelnijTalie();
    else if (id === 'ogolne_obwod_pasa_t') {
      if (taliaTimer) taliaPoSkasowaniu();
      taliaOdrzucona = false;
    }
  });
  document.addEventListener('input', (e) => {
    const id = e.target && e.target.id;
    if (id === 'ogolne_obwod_pasa_t') {
      if (document.getElementById(TALIA_ZNACZNIK_ID)) taliaOdrzucona = true;
      usunZnacznikTalii();
      clearTimeout(taliaTimer);
      taliaTimer = e.target.value.trim() || taliaOdrzucona ? 0 : setTimeout(taliaPoSkasowaniu, 500);
    } else if (id === 'ogolne_wzrost_t' || id === 'ogolne_masa_ciala_t') uzupelnijTalie(true);
  });
  // „Wstaw” z historii (także przez „Skopiuj ostatnie”) ustawia pola bez natywnego „change”.
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[onclick]') : null;
    if (a && /f_ant_wstaw_historia_data\(|f_przenies_wartoscz_historii\(/.test(a.getAttribute('onclick'))) uzupelnijTalie();
  });

  // Serum czyści pola po zapisie — znacznik nie może zostać przy pustym polu.
  function modTaliaZnacznik() {
    const z = document.getElementById(TALIA_ZNACZNIK_ID);
    if (!z) return;
    const pole = document.getElementById('ogolne_obwod_pasa_t');
    if (!pole || pole.value !== z.dataset.wartosc) z.remove();
  }

  // --- LEKI PRZEPISANE (karta IPOM): „Wybierz” na zielono, gdy lek był ---
  // --- przepisany w ciągu ostatnich 12 miesięcy                          ---
  //
  // Okno otwiera ipomjs (kod-serum/ipomjs-2026-11-05.js, .x-ipomPrescriptedDrugs):
  // ser.openPopupAjax(…/ipom/prescriptedDrugsDataRefresh) → div#ipomPrescriptedDrugsList
  // z table#ipomPrescriptedDrugs, potem $Q("#ipomPrescriptedDrugs").tablesorter
  // (dateFormat "uk", kolumna 3 „Wybierz” bez sortowania). Kolumny: Lek, Ile razy
  // przepisano, Ostatnio przepisano (dd-mm-rrrr), Wybierz (input.x-drugPrescriptedCheckbox).
  // Każde otwarcie wczytuje tabelę na nowo (nowy element) — znaczymy raz na tabelę
  // i liczbę wierszy. Od 3.177 zielony cały wiersz (klasa na TR; pod kursorem
  // zostaje podświetlenie Serum). Sortowanie przenosi całe TR, więc klasa jedzie
  // z wierszem; klasa TR to dla obserwatora szum (isNoiseMutation) — bez dodatkowego ticka.
  const lekiOznaczone = new WeakMap(); // tabela → liczba wierszy przy oznaczaniu

  function modLekiPrzepisaneSwieze() {
    const tabela = document.getElementById('ipomPrescriptedDrugs');
    if (!tabela || lekiOznaczone.get(tabela) === tabela.rows.length) return;
    lekiOznaczone.set(tabela, tabela.rows.length);
    const nagl = tabela.tHead?.rows[0];
    if (!nagl) return;
    let kolData = -1;
    for (let i = 0; i < nagl.cells.length; i++) {
      if (/ostatnio\s+przepisano/i.test(nagl.cells[i].textContent)) { kolData = i; break; }
    }
    if (kolData < 0) { dbg('LEKI PRZEPISANE: brak kolumny „Ostatnio przepisano”'); return; }
    const granica = new Date();
    granica.setHours(0, 0, 0, 0);
    granica.setFullYear(granica.getFullYear() - 1);
    let n = 0;
    for (const tb of tabela.tBodies) {
      for (const r of tb.rows) {
        const m = /(\d{2})-(\d{2})-(\d{4})/.exec(r.cells[kolData]?.textContent || '');
        if (!r.getElementsByClassName('x-drugPrescriptedCheckbox')[0]) continue;
        const swiezy = !!m && new Date(+m[3], +m[2] - 1, +m[1]) >= granica;
        r.classList.toggle('serum-lek-swiezy', swiezy);
        if (swiezy) n++;
      }
    }
    dbg('LEKI PRZEPISANE: ' + n + ' z ' + (tabela.rows.length - 1) + ' z ostatnich 12 mies.');
  }

  // Klik w dowolne miejsce wiersza = klik w jego „Wybierz” (3.179). ipomjs nie
  // wiąże zdarzeń z wierszami ani z checkboksami (tablesorter tylko z nagłówkami
  // TH), a „Wstaw” czyta wyłącznie :checked z .list — wystarcza cb.click()
  // (natywne przełączenie + click/change, jak myszą). Klik w sam checkbox lub
  // inny element sterujący zostawiamy przeglądarce; zaznaczanie tekstu myszą
  // i drugi klik podwójnego kliknięcia nie przełączają. Kursor: sam CSS (okno
  // budowane od nowa przy każdym otwarciu) — zero kroku w ticku.
  const LEK_WIERSZ = '#ipomPrescriptedDrugs > tbody > tr';

  document.addEventListener('click', (event) => {
    if (event.button !== 0 || event.detail > 1) return;
    const t = event.target;
    if (!(t instanceof Element)) return;
    const row = t.closest(LEK_WIERSZ);
    if (!row) return;
    const sterujacy = t.closest('a, button, input, select, textarea, label');
    if (sterujacy && row.contains(sterujacy)) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && row.contains(sel.anchorNode)) return;
    const cb = row.getElementsByClassName('x-drugPrescriptedCheckbox')[0];
    if (!cb || cb.disabled) return;
    cb.click();
    dbg('LEKI PRZEPISANE: klik wiersz → Wybierz ' + (cb.checked ? 'zaznaczony' : 'odznaczony'));
  }, true);

  // --- PRODUKTY DODATKOWE (słownik w div.przegladarka): klik w wiersz → checkbox (3.185) ---
  // Kształt (struktura/edycja-wizyty.md, inspektor 20.11.2026):
  //   table.wiersz_niski > tbody > tr.tr_parzysty|tr_nieparzysty
  //     > td Kod usługi | td Kod | td.l Nazwa procedury | td Kod świadczenia | td ICD-9 |
  //       td > input#poz_dod_prod_<N>[type=checkbox][onclick="f_poz_dodaj_dod_prod(this.value);"]
  // Wiersz rozpoznajemy po tym checkboksie (id i value nie są stałe). cb.click()
  // = natywne przełączenie + onclick Serum, dokładnie jak klik myszą w checkbox.
  // Nagłówki sekcji (np. BUDŻET POWIERZONY…) mają własny checkbox poza takim
  // wierszem — ich nie ruszamy. Kursor samym CSS, zero pracy w ticku.
  const PROD_DOD_CB = 'input[type="checkbox"][onclick^="f_poz_dodaj_dod_prod("]';

  document.addEventListener('click', (event) => {
    if (event.button !== 0 || event.detail > 1) return;
    const t = event.target;
    if (!(t instanceof Element)) return;
    const row = t.closest('tr');
    if (!row || !row.parentElement || !row.parentElement.parentElement ||
        !row.parentElement.parentElement.classList.contains('wiersz_niski')) return;
    const sterujacy = t.closest('a, button, input, select, textarea, label');
    if (sterujacy && row.contains(sterujacy)) return;
    let cb = null;
    for (const td of row.cells) {
      const c = td.querySelector(':scope > ' + PROD_DOD_CB);
      if (c) { cb = c; break; }
    }
    if (!cb || cb.disabled) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && row.contains(sel.anchorNode)) return;
    cb.click();
    dbg('PRODUKTY DODATKOWE: klik wiersz → ' + (cb.checked ? 'zaznaczony' : 'odznaczony') + ' ' + cb.id);
  }, true);

  // --- SZABLONY IPOM (okno „Wizyty kontrolne”, #templateIPOM): klik w wiersz → Wstaw (3.183) ---
  // Dane: ipom-szablony-diag 08.12.2026 (~/serum-audyt, struktura/ipom.md):
  //   div#templateIPOM.popup-window > … > table.list > tbody > tr (bez klas i zdarzeń)
  //     > 5 × td (L.p, nazwa, personel, tworzący, data), td.1 z
  //       <button onclick="ser.ipom.templateAddIPOM(id)">Wstaw</button>
  //       <button onclick="f_wiz_usun_sza_ipom(id)">Usun</button>  ← kasuje BEZ pytania
  // Okno budowane od nowa przy każdym otwarciu (openPopupAjax) — kursor samym CSS,
  // zero pracy w ticku. Komórka akcji jest w całości pominięta: chybiony klik obok
  // „Usun” nie może wstawić szablonu (pytanie o nadpisanie serum-ui potwierdza sam).
  document.addEventListener('click', (event) => {
    if (event.button !== 0 || event.detail > 1) return;
    const t = event.target;
    if (!(t instanceof Element)) return;
    const cell = t.closest('#templateIPOM table.list > tbody > tr > td');
    if (!cell) return;
    const row = cell.parentElement;
    if (cell === row.lastElementChild || cell.getElementsByTagName('button')[0]) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && row.contains(sel.anchorNode)) return;
    const wstaw = row.querySelector('button[onclick^="ser.ipom.templateAddIPOM("]');
    if (!wstaw || wstaw.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    dbg('SZABLONY IPOM: klik wiersz → Wstaw (' + wstaw.getAttribute('onclick').slice(25, -1) + ')');
    wstaw.click();
  }, true);

  // --- MINI PAGINACJA OBOK „FILTRUJ” (kopia paginacji z dołu listy wizyt) ---
  //
  // Tylko w widoku listy pacjentów, rozpoznawanym po STANIE Serum — bez
  // pikseli i bez czytania układu strony (dane: ~/serum-audyt,
  // struktura/lista-wizyt.md):
  //  1. Okna uf_pokaz_div (Edycja wizyty, karta IPOM, PACJENT PODSUMOWANIE,
  //     DODAWANIE SKIEROWANIA…): ich poziom Serum trzyma w globalnej
  //     uf_p_poziom_div (uf_pokaz_div ją zwiększa, uf_schowaj_div przelicza
  //     z rozmiarów przesłon), 0 = żadnego okna. roboczy-diag 30.11: 2 przy
  //     wizycie z podsumowaniem pacjenta, 0 po powrocie do listy.
  //  2. Popupy serum2 (Recepty, LEKI PRZEPISANE, ICD9, wydruki…):
  //     div.popup-window.show; w zrzutach widoku listy nie ma żadnego.
  //  3. Lista wizyt w div#lista i „Filtruj” tej listy.
  // Okno komunikatu na czas wczytywania (#_uf_komunikat; 0,46 s przy
  // otwieraniu karty IPOM w ipom-esc-diag 19.11) nie zmienia uf_p_poziom_div
  // i celowo NIE chowa paginacji — wczytywanie nad listą nie jest innym
  // widokiem, a chowanie na ten czas dawałoby mignięcie.
  //
  // Do 3.173 bramką był „widoczny” (po prostokącie) div.przegladarka oraz
  // elementFromPoint na środku „Filtruj”, pamiętany przez 1 s. Otwarte okna
  // uf_pokaz_div mają jednak WYSOKOŚĆ 0 (treść wystaje poza div: 1901×0
  // z zawartością w ipom-esc-diag 19.11, „widocznych 0” we wszystkich 136
  // zrzutach serum-diag 03–18.11), więc pierwsza bramka nie łapała niczego,
  // a o pokazaniu decydował piksel pod „Filtruj” — stąd paginacja
  // pojawiająca się i znikająca nad oknami (03.12: LEKI PRZEPISANE nad
  // kartą IPOM, zwłaszcza przy ruchach kursora w pobliżu).

  const PAGER_TABLE_ID = 'table_div_stronicowanie_wizyty';
  let topPagerEl = null;
  let filtrujListyEl = null;
  let brakPoziomuOkienZalogowany = false;

  function oknoSerumNadLista() {
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const poziom = Number(uw.uf_p_poziom_div);
    if (poziom > 0) return true;
    if (!(poziom >= 0) && !brakPoziomuOkienZalogowany) {
      // Zmiennej nie ma (np. osobne okno przeglądarki) albo Serum zmieniło
      // kod okien — zostają bramki popupów i listy, a w logu jeden ślad.
      brakPoziomuOkienZalogowany = true;
      dbg('mini-paginacja: brak liczbowego uf_p_poziom_div (' + typeof uw.uf_p_poziom_div + ')');
    }
    return pokazanePopupy().length > 0;
  }

  // Lista wizyt = tabela bezpośrednio w div#lista z nagłówkami „pacjent” +
  // „akcja”/„pesel”/„lp” (tabeleStrony, pamięć w obrębie ticka). Sam id
  // tabeli paginacji nie wystarcza: ten sam szablon bywa w osobnym oknie
  // przeglądarki z receptami, gdzie skrypt też działa.
  function jestListaWizytNaStronie() {
    return tabeleStrony().wizyty.length > 0;
  }

  // „Filtruj” listy wizyt (inspektor):
  //   <a class="a_akc" href="javascript:wiz_f_zastosuj_filtr(1);">Filtruj</a>
  // HISTORIA WIZYT ma wizhist_f_zastosuj_filtr, więc href wskazuje tylko
  // listę. Węzeł pamiętamy, dopóki jest w dokumencie — selektor idzie
  // dopiero wtedy, gdy Serum go podmieni.
  function filtrujListy() {
    if (!filtrujListyEl?.isConnected) filtrujListyEl = document.querySelector('a[href*="wiz_f_zastosuj_filtr"]');
    return filtrujListyEl;
  }

  function findPagerCells(table) {
    return [...table.querySelectorAll('td')].filter((td) => /^\d+$/.test(normLabel(td.textContent)));
  }

  function positionTopPager(panel, filtrujRect) {
    const panelRect = panel.getBoundingClientRect();
    const top = filtrujRect.top + window.scrollY + (filtrujRect.height - panelRect.height) / 2;
    const left = filtrujRect.left + window.scrollX - panelRect.width - 8;
    setStyleIfChanged(panel, 'top', Math.max(0, Math.round(top)) + 'px');
    setStyleIfChanged(panel, 'left', Math.max(0, Math.round(left)) + 'px');
  }

  function usunTopPager() {
    topPagerEl?.remove();
    topPagerEl = null;
  }

  function syncTopPager() {
    // Od najtańszego: getElementById, jedna zmienna Serum + żywa lista
    // popupów, lista wizyt (pamięć ticka). Reszta tylko w widoku listy.
    const table = document.getElementById(PAGER_TABLE_ID);
    if (!table || mierz('pager:okno', oknoSerumNadLista) || !mierz('pager:listaWizyt', jestListaWizytNaStronie)) {
      usunTopPager();
      return;
    }

    const filtrujBtn = mierz('pager:filtruj', filtrujListy);
    // „Filtruj” bez wymiarów (schowany) — nie ma do czego przypiąć paginacji.
    const filtrujRect = filtrujBtn?.getBoundingClientRect();
    if (!filtrujRect?.width || !filtrujRect.height) {
      usunTopPager();
      return;
    }

    const cells = mierz('pager:komorki', () => findPagerCells(table));
    if (cells.length < 2) {
      usunTopPager();
      return;
    }

    const signature = mierz('pager:sygnatura', () => cells
      .map((td) => normLabel(td.textContent) + (td.querySelector('.klocek') ? 'L' : 'A'))
      .join(','));

    if (topPagerEl?.isConnected && topPagerEl.dataset.sig === signature) {
      mierz('pager:pozycjonowanie', () => positionTopPager(topPagerEl, filtrujRect));
      return;
    }

    usunTopPager();
    topPagerEl = document.createElement('div');
    topPagerEl.id = 'serum-ui-top-pager';
    topPagerEl.dataset.sig = signature;
    topPagerEl.style.cssText = 'position:absolute; z-index:2147483000; display:flex; gap:4px;';

    for (const td of cells) {
      const klocek = td.querySelector('.klocek');
      let item;
      if (klocek) {
        item = klocek.cloneNode(true);
      } else {
        item = document.createElement('div');
        item.className = 'klocek';
        item.textContent = normLabel(td.textContent);
        item.style.cursor = 'default';
        item.style.opacity = '0.6';
      }
      topPagerEl.appendChild(item);
    }

    document.body.appendChild(topPagerEl);
    mierz('pager:przebudowa+pozycja', () => positionTopPager(topPagerEl, filtrujRect));
  }

  // --- LABORATORIUM: kopiowanie wyników z Serum (fallback gdy 10.1.1.140 nie działa) ---
  // Do 3.190 przycisk „Skopiuj ostatnie wyniki” na zakładce LABORATORIUM;
  // od 3.191 tylko „Wklej ostatnie wyniki” nad zakładką (modLabWklejWyniki).
  // Te same reguły formatowania/oznaczania poza normą co lab-to-serum.user.js
  // (kopiowanie z 10.1.1.140), tylko źródło danych to podgląd „PODGLĄD WYNIKÓW”
  // otwierany przyciskiem „Wyniki” w tabeli zleceń zakładki LABORATORIUM.

  const CONFIG_LAB = {
    outOfRangeMarker: ' <<-------',
    excludeResultNames: ['Ilość glukozy'],
    resultGroups: [
      { id: 'thyroid', names: ['TSH', 'FT3', 'FT4', 'fT3', 'fT4'] },
      { id: 'b12', names: ['B12', 'witamina B12', 'kwas foliowy', 'folian', 'homocysteina'] },
      {
        id: 'iron',
        names: [
          'żelazo', 'TIBC', 'ferrytyna', 'ferritin', 'ferritina', '=FER',
          'transferyna', 'wysycenie transferyny', 'sat. transferyny',
        ],
      },
      { id: 'calcium', names: ['wapń', 'wapń zjonizowany', 'Witamina D3 Tot (25-OH)'] },
      {
        id: 'glucoseInsulin',
        names: [
          'Glukoza na czczo', 'Glukoza po 120 min', 'Glukoza 120 min', 'Glukoza',
          'Insulina na czczo', 'Insulina po 120 min', 'Insulina',
        ],
      },
      { id: 'crpFibrynogen', names: ['CRP', 'białko C-reaktywne', 'fibrynogen'] },
    ],
    morphologyKeyParams: [
      'WBC', 'RBC', 'HGB', 'MPV', 'MCV', 'MCH', 'PLT', 'HCT', 'RDW',
      'hematokryt', 'leukocyty', 'erytrocyty', 'hemoglobina', 'płytki krwi', 'trombocyty',
    ],
    morphologyDiffCountParams: ['NEU', 'LYM', 'MON', 'MONO', 'EOS', 'EO', 'BAS', 'BAZO', 'IG', 'GRA'],
    morphologyOtherHints: [
      'neu%', 'neu %', 'lym%', 'lym %', 'mono%', 'eo%', 'eos%', 'eoz%', 'bas%', 'bazo%', 'mon%',
      'neutro', 'limf', 'mono', 'eozyn', 'bazof', 'mchc', 'pdw', 'retikul', 'nrbc', 'blast',
      'aniz', 'poik', 'niedojrz', 'jac3', 'ig#', 'ig %',
    ],
    morphologyDeviationRatio: 0.4,
    obParamNames: ['OB', 'O.B.', 'odczyn biernackiego'],
    absoluteThresholds: [
      { names: ['CRP'], aboveOrEqual: 0.6 },
      { names: ['fibrynogen'], aboveOrEqual: 2.7 },
      { names: ['B12', 'witamina B12'], below: 550 },
      { names: ['kwas foliowy', 'folian'], below: 15 },
      { names: ['homocysteina'], above: 7.5 },
      { names: ['Witamina D3 Tot (25-OH)'], below: 50 },
      // DHEAS w ug/dl: do 100 włącznie oznaczamy mimo normy laboratorium (23.12.2026).
      { names: ['DHEAS', 'siarczan DHEA'], belowOrEqual: 100 },
      { names: ['TSH'], above: 3 },
      {
        names: ['FT4', 'fT4', 'FT-4', 'Free T4', 'tyroksyna wolna', 'T4 wolna'],
        excludeNames: ['FT3', 'fT3'],
        below: 16,
      },
      { names: ['żelazo', 'zelazo'], below: 13.0 },
      {
        names: ['ferrytyna', 'ferritin', 'ferritina', 'Ferrytyna w surowicy', '=FER'],
        excludeNames: ['transferyna', 'wysycenie transferyny', 'żelazo', 'zelazo'],
        below: 40,
      },
      {
        names: ['potas', 'kaliemia', 'Potas w surowicy', 'Potas (K)', '=K', '=K+'],
        excludeNames: ['kwas foliowy', 'folian'],
        belowOrEqual: 4.4,
      },
      { names: ['OB', 'O.B.', 'odczyn biernackiego'], above: 15 },
      { names: ['Insulina po 120 min'], above: 29, exclusive: true },
      { names: ['Insulina na czczo', 'Insulina'], aboveOrEqual: 9 },
    ],
  };

  function normalizeLabText(text) {
    return (text || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  }

  function normalizeParamName(name) {
    return normalizeLabText(name)
      .toLowerCase()
      .replace(/ą/g, 'a').replace(/ć/g, 'c').replace(/ę/g, 'e').replace(/ł/g, 'l')
      .replace(/ń/g, 'n').replace(/ó/g, 'o').replace(/ś/g, 's').replace(/ź/g, 'z').replace(/ż/g, 'z')
      .replace(/[-–—:]/g, '')
      .replace(/\s+/g, '');
  }

  function getParamCoreName(nazwa) {
    const base = normalizeParamName(nazwa).split(/[\(\[]/)[0];
    const match = base.match(/^[a-z0-9+]+/);
    return match ? match[0] : base;
  }

  function paramNameMatches(nazwa, patterns) {
    const normalized = normalizeParamName(nazwa);
    const core = getParamCoreName(nazwa);
    return patterns.some((pattern) => {
      if (pattern.startsWith('=')) {
        const exactTarget = normalizeParamName(pattern.slice(1));
        return core === exactTarget || normalized === exactTarget;
      }
      const target = normalizeParamName(pattern);
      return normalized === target || normalized.includes(target) || core.includes(target);
    });
  }

  function isPotassiumParam(nazwa) {
    if (/kwas\s*foli|folian/i.test(nazwa)) return false;
    const normalized = normalizeParamName(nazwa);
    const core = getParamCoreName(nazwa);
    if (core === 'k' || core.startsWith('k+')) return true;
    return /potas|kaliemia|kalium/.test(normalized);
  }

  function isFt4Param(nazwa) {
    if (getParamCoreName(nazwa) === 'ft3') return false;
    const normalized = normalizeParamName(nazwa);
    return (
      normalized.includes('ft4') || normalized.includes('freet4') ||
      normalized.includes('tyroksynawolna') || normalized.includes('t4wolna')
    );
  }

  function isTotalCholesterolParam(nazwa) {
    const normalized = normalizeParamName(nazwa);
    if (!normalized.includes('cholesterol')) return false;
    if (normalized.includes('hdl') || normalized.includes('ldl') || normalized.includes('niehdl') || normalized.includes('nonhdl')) {
      return false;
    }
    return normalized === 'cholesterol';
  }

  function isLdlCholesterolParam(nazwa) {
    const normalized = normalizeParamName(nazwa);
    return normalized.includes('cholesterolldl') || normalized === 'ldlcholesterol';
  }

  function isMorphologyKeyParam(nazwa) {
    return paramNameMatches(nazwa, CONFIG_LAB.morphologyKeyParams);
  }

  function isPercentUnit(jednostka) {
    const unit = normalizeLabText(jednostka).toLowerCase();
    return unit === '%' || unit.includes('%');
  }

  function isMorphologyPercentParam(nazwa, jednostka = '') {
    const normalized = normalizeParamName(nazwa);
    if (!/%/.test(normalized) && !isPercentUnit(jednostka)) return false;
    return /^(neu|lym|mono|mon|eos|eo|eoz|bas|baz|bazo|ret|ig|gra|nrbc)/.test(normalized);
  }

  function isMorphologyDiffCountParam(nazwa, jednostka = '') {
    if (/%/.test(normalizeParamName(nazwa)) || isPercentUnit(jednostka)) return false;
    const core = getParamCoreName(nazwa);
    if (/^(neu|lym|mono|mon|eos|eo|eoz|bas|baz|bazo|ig|gra)$/.test(core)) return true;
    return CONFIG_LAB.morphologyDiffCountParams.some((pattern) => core === normalizeParamName(pattern));
  }

  function isMorphologyFortyPercentParam(nazwa, jednostka = '') {
    if (isMorphologyKeyParam(nazwa)) return false;
    if (isMorphologyPercentParam(nazwa, jednostka)) return true;
    if (isMorphologyDiffCountParam(nazwa, jednostka)) return true;
    return paramNameMatches(nazwa, CONFIG_LAB.morphologyOtherHints);
  }

  function isObParam(nazwa) {
    return paramNameMatches(nazwa, CONFIG_LAB.obParamNames);
  }

  function isMorphologyParam(nazwa, jednostka = '') {
    if (isObParam(nazwa)) return false;
    return isMorphologyKeyParam(nazwa) || isMorphologyFortyPercentParam(nazwa, jednostka);
  }

  function parseResultNumber(text) {
    let value = normalizeLabText(text);
    if (!value) return NaN;
    value = value.replace(/[​-‍﻿]/g, '').replace(/^[<>=≤≥]+/g, '').trim();
    const token = value.match(/-?\d+(?:[.,]\d+)?/);
    if (!token) return NaN;
    let raw = token[0];
    const lastComma = raw.lastIndexOf(',');
    const lastDot = raw.lastIndexOf('.');
    if (lastComma >= 0 && lastDot >= 0) {
      raw = lastComma > lastDot ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
    } else if (lastComma >= 0) {
      raw = raw.replace(',', '.');
    }
    const num = parseFloat(raw);
    return Number.isFinite(num) ? num : NaN;
  }

  function parseNormRange(normy) {
    const value = normalizeLabText(normy);
    if (!value) return null;
    const range = value.match(/([\d.,]+)\s*-\s*([\d.,]+)/);
    if (range) return { type: 'range', low: parseResultNumber(range[1]), high: parseResultNumber(range[2]) };
    const maxOnly = value.match(/^(?:do\s+|<\s*|≤\s*|max\.?\s*)([\d.,]+)/i);
    if (maxOnly) return { type: 'max', high: parseResultNumber(maxOnly[1]) };
    const minOnly = value.match(/^(?:>\s*|≥\s*|min\.?\s*)([\d.,]+)/i);
    if (minOnly) return { type: 'min', low: parseResultNumber(minOnly[1]) };
    return null;
  }

  function formatNormy(normy) {
    const value = normalizeLabText(normy);
    if (!value) return '';
    if (/^do\s+/i.test(value)) return value;
    return value.replace(/([\d.,]+)\s*-\s*([\d.,]+)/g, '$1 - $2');
  }

  function matchesAbsoluteThreshold(nazwa, value) {
    if (Number.isNaN(value)) return false;
    if (isPotassiumParam(nazwa) && value <= 4.4) return true;
    if (isFt4Param(nazwa) && value < 16) return true;
    if (isTotalCholesterolParam(nazwa)) return value > 8.0 || value < 4.4;
    if (isLdlCholesterolParam(nazwa)) return value > 3.3;

    const rules = CONFIG_LAB.absoluteThresholds;
    const exclusiveRule = rules.find((rule) => rule.exclusive && paramNameMatches(nazwa, rule.names));
    const applicableRules = exclusiveRule ? [exclusiveRule] : rules;

    for (const rule of applicableRules) {
      if (!paramNameMatches(nazwa, rule.names)) continue;
      if (rule.excludeNames && paramNameMatches(nazwa, rule.excludeNames)) continue;
      if (rule.aboveOrEqual !== undefined && value >= rule.aboveOrEqual) return true;
      if (rule.above !== undefined && value > rule.above) return true;
      if (rule.below !== undefined && value < rule.below) return true;
      if (rule.belowOrEqual !== undefined && value <= rule.belowOrEqual) return true;
    }
    return false;
  }

  function isStandardOutOfRange(value, range) {
    if (Number.isNaN(value) || !range) return false;
    if (range.type === 'range') {
      if (!Number.isNaN(range.low) && value < range.low) return true;
      if (!Number.isNaN(range.high) && value > range.high) return true;
      return false;
    }
    if (range.type === 'max' && !Number.isNaN(range.high)) return value > range.high;
    if (range.type === 'min' && !Number.isNaN(range.low)) return value < range.low;
    return false;
  }

  function isFortyPercentOutOfRange(value, range) {
    if (Number.isNaN(value) || !range) return false;
    const ratio = CONFIG_LAB.morphologyDeviationRatio;
    if (range.type === 'range') {
      if (!Number.isNaN(range.low) && range.low > 0 && (range.low - value) / range.low >= ratio) return true;
      if (!Number.isNaN(range.high) && range.high > 0 && (value - range.high) / range.high >= ratio) return true;
      return false;
    }
    if (range.type === 'max' && !Number.isNaN(range.high) && range.high > 0) {
      return (value - range.high) / range.high >= ratio;
    }
    if (range.type === 'min' && !Number.isNaN(range.low) && range.low > 0) {
      return (range.low - value) / range.low >= ratio;
    }
    return false;
  }

  function shouldMarkOutOfRange({ nazwa, jednostka, wartosc, normy }) {
    const value = parseResultNumber(wartosc);
    if (Number.isNaN(value)) return false;
    if (matchesAbsoluteThreshold(nazwa, value)) return true;
    if (isTotalCholesterolParam(nazwa) || isLdlCholesterolParam(nazwa)) return false;

    const range = parseNormRange(normy);
    if (isUricAcidOverNinetyPercent(nazwa, value, range)) return true;
    if (isMorphologyKeyParam(nazwa)) return isStandardOutOfRange(value, range);
    if (isMorphologyFortyPercentParam(nazwa, jednostka)) return isFortyPercentOutOfRange(value, range);
    return isStandardOutOfRange(value, range);
  }

  // Kwas moczowy: oznaczamy już powyżej 90% zakresu normy (dół zakresu = 0%,
  // góra = 100%), np. norma 140-340 → próg 320, więc 336 dostaje znacznik
  // mimo że formalnie mieści się w normie. Wyjście poza zakres łapie dalej
  // standardowa reguła.
  function isUricAcidOverNinetyPercent(nazwa, value, range) {
    if (!paramNameMatches(nazwa, ['kwas moczowy'])) return false;
    if (!range || range.type !== 'range' || Number.isNaN(range.low) || Number.isNaN(range.high)) return false;
    if (range.high <= range.low) return false;
    return value > range.low + 0.9 * (range.high - range.low);
  }

  function formatResultLine({ nazwa, jednostka, wartosc, normy }) {
    let line = nazwa + '  ' + wartosc;
    if (jednostka) line += ' ' + jednostka;
    const formattedNormy = formatNormy(normy);
    if (formattedNormy) line += ' (' + formattedNormy + ')';
    if (shouldMarkOutOfRange({ nazwa, jednostka, wartosc, normy })) line += CONFIG_LAB.outOfRangeMarker;
    return line;
  }

  function shouldExcludeLabResult({ nazwa }) {
    const normalizedName = normalizeLabText(nazwa).toLowerCase();
    return CONFIG_LAB.excludeResultNames.some((excluded) => {
      const normalizedExcluded = normalizeLabText(excluded).toLowerCase();
      return normalizedName === normalizedExcluded || normalizedName.includes(normalizedExcluded);
    });
  }

  function findResultGroup(nazwa) {
    const normalized = normalizeParamName(nazwa);
    for (const group of CONFIG_LAB.resultGroups) {
      for (const pattern of group.names) {
        const target = normalizeParamName(pattern);
        if (normalized === target || normalized.includes(target) || target.includes(normalized)) return group.id;
      }
    }
    return null;
  }

  function getOrderInGroup(groupId, nazwa) {
    const group = CONFIG_LAB.resultGroups.find((item) => item.id === groupId);
    if (!group) return 999;
    const normalized = normalizeParamName(nazwa);
    let best = 999;
    group.names.forEach((pattern, index) => {
      const target = normalizeParamName(pattern);
      if (normalized === target || normalized.includes(target) || target.includes(normalized)) {
        best = Math.min(best, index);
      }
    });
    return best;
  }

  function extractParamNameFromLine(line) {
    const match = line.match(/^(.+?)\s{1,2}[\d,<≥>]/);
    return match ? normalizeLabText(match[1]) : normalizeLabText(line.split(/\s+/)[0] || '');
  }

  function addObMorphologySeparator(prevLine, nextLine) {
    if (!prevLine || !nextLine) return false;
    const prevName = extractParamNameFromLine(prevLine);
    const nextName = extractParamNameFromLine(nextLine);
    const prevOb = isObParam(prevName);
    const nextOb = isObParam(nextName);
    const prevMorph = isMorphologyParam(prevName);
    const nextMorph = isMorphologyParam(nextName);
    return (prevOb && nextMorph) || (prevMorph && nextOb);
  }

  function joinBatchLines(items) {
    const sorted = [...items].sort((a, b) => a.collectOrder - b.collectOrder);
    const lines = [];
    for (let i = 0; i < sorted.length; i++) {
      const item = sorted[i];
      if (i > 0) {
        const prev = sorted[i - 1];
        const prevMorph = isMorphologyParam(prev.nazwa, prev.jednostka);
        const currMorph = isMorphologyParam(item.nazwa, item.jednostka);
        // Blok morfologii oddzielamy pustym wierszem od WSZYSTKICH pozostałych
        // wyników (dawniej tylko od OB) — pusty wiersz przy każdym wejściu
        // w morfologię (np. nad WBC) i wyjściu z niej. Pod OB też pusty wiersz.
        const prevOb = isObParam(prev.nazwa);
        const currOb = isObParam(item.nazwa);
        if (prevMorph !== currMorph || (prevOb && !currOb)) lines.push('');
      }
      lines.push(item.line);
    }
    return lines.join('\n');
  }

  function buildLabResultsBody(rows) {
    if (!rows.length) return '';

    const groupedLines = new Map();
    const ungroupedBatches = new Map();

    for (const row of rows) {
      const line = formatResultLine(row);
      const groupId = row.bezGrupy ? null : findResultGroup(row.nazwa);
      if (groupId) {
        if (!groupedLines.has(groupId)) groupedLines.set(groupId, []);
        groupedLines.get(groupId).push({ order: getOrderInGroup(groupId, row.nazwa), collectOrder: row.collectOrder, line });
      } else {
        if (!ungroupedBatches.has(row.batchId)) ungroupedBatches.set(row.batchId, []);
        ungroupedBatches.get(row.batchId).push({ nazwa: row.nazwa, jednostka: row.jednostka, collectOrder: row.collectOrder, line });
      }
    }

    const sectionBodies = [];
    for (const group of CONFIG_LAB.resultGroups) {
      const items = groupedLines.get(group.id);
      if (!items?.length) continue;
      items.sort((a, b) => a.order - b.order || a.collectOrder - b.collectOrder);
      sectionBodies.push({ sortKey: Math.min(...items.map((item) => item.collectOrder)), text: items.map((item) => item.line).join('\n') });
    }
    for (const items of ungroupedBatches.values()) {
      sectionBodies.push({ sortKey: Math.min(...items.map((item) => item.collectOrder)), text: joinBatchLines(items) });
    }
    sectionBodies.sort((a, b) => a.sortKey - b.sortKey);

    const parts = [];
    for (let i = 0; i < sectionBodies.length; i++) {
      const text = sectionBodies[i].text;
      if (!text) continue;
      if (i > 0 && parts.length) {
        const prevText = parts[parts.length - 1];
        const prevLines = prevText.split('\n').filter((l) => l.trim());
        const currLines = text.split('\n').filter((l) => l.trim());
        if (addObMorphologySeparator(prevLines[prevLines.length - 1], currLines[0])) {
          parts[parts.length - 1] = `${prevText}\n`;
        }
      }
      parts.push(text);
    }
    return parts.join('\n\n');
  }

  // --- DOM: tabela zleceń LABORATORIUM + podgląd „PODGLĄD WYNIKÓW” ---

  let labCopyRunning = false;
  let labHeadingCache = null;
  let labPopupTableCache = null;

  // Wynik per TABELA, ważny dopóki nie podmieni się jej wiersz nagłówka.
  // Serum buduje układ strony z zagnieżdżonych tabel, więc .textContent
  // pierwszego wiersza tabeli-layoutu serializuje pół dokumentu. W logu z
  // 09.09.2026 ta funkcja kosztowała 12,11 ms średnio i 129 SEKUND łącznie —
  // druga najdroższa linijka skryptu. Tabela-layout nigdy nie stanie się
  // tabelą zleceń, więc odpowiedź wystarczy policzyć raz.
  const labOrdersTableCache = new WeakMap();

  function isLabOrdersTable(t) {
    const headerRow = t.tHead?.rows[0] || t.rows[0];
    const zapamietane = labOrdersTableCache.get(t);
    if (zapamietane && zapamietane.headerRow === headerRow) return zapamietane.wynik;
    // textContent zamiast innerText — innerText wymusza synchroniczny
    // reflow (musi znać faktyczny, wyrenderowany układ), a tu liczy się
    // tylko obecność słów kluczowych w nagłówku.
    const h = normalizeLabText(headerRow?.textContent || '').toLowerCase();
    const wynik = h.includes('numer zlecenia') && h.includes('zlecone badania');
    labOrdersTableCache.set(t, { headerRow, wynik });
    return wynik;
  }

  function findLabOrdersTable() {
    // Bez bramki po tekście całego <body> — ta wymagała serializacji ~10 mln
    // znaków. Tabelę wskazuje id (tabeleStrony, raz na tick), a ocena
    // nagłówka jest zapamiętana (labOrdersTableCache).
    return tabeleStrony().lab;
  }

  function findLabRowWynikButton(row) {
    const candidates = [...row.querySelectorAll('a, button, input[type="button"], [role="button"]')];
    return candidates.find((el) => normalizeLabText(el.textContent || el.value).toLowerCase() === 'wyniki') || null;
  }

  function findLabOrderApprovalColumnIndex(table) {
    const headerRow = table.querySelector('thead tr') || table.querySelector('tr');
    const cells = [...(headerRow?.querySelectorAll('th, td') || [])];
    return cells.findIndex((c) => normalizeLabText(c.textContent).toLowerCase().includes('czas zatwierdzenia'));
  }

  // Sama data (bez godziny/minuty) z „Czas zatwierdzenia” — to pole to
  // faktycznie data WYKONANIA badania, nie moment zatwierdzenia całego
  // zlecenia w systemie. Osobne zlecenia z tego samego dnia bywają
  // zatwierdzane o różnych godzinach, więc grupowanie po dniu (nie po
  // dokładnym znaczniku czasu) jest tym, co faktycznie odpowiada „ostatnim
  // wynikom” z wizyty.
  function parseLabOrderDateOnly(raw) {
    const m = normalizeLabText(raw).match(/(\d{2})-(\d{2})-(\d{4})/);
    if (!m) return 0;
    const [, d, mo, y] = m;
    return new Date(+y, +mo - 1, +d).getTime();
  }

  // Pacjent może mieć ostatnie wyniki rozbite na KILKA osobnych zleceń
  // zatwierdzonych tego samego dnia, ale o różnych godzinach (np. jedno na
  // 8/9, drugie na 25/25 parametrów) — branie tylko pierwszego wiersza z
  // przyciskiem „Wyniki”, albo grupowanie po dokładnym znaczniku czasu
  // (co do minuty), kopiowało wtedy tylko część wyników. Zwracamy przyciski
  // wszystkich zleceń, których „Czas zatwierdzenia” wypada na najnowszy DZIEŃ
  // (ex aequo dozwolone, niezależnie od godziny).
  function findLatestWynikiButtons(table) {
    const approvalColIdx = findLabOrderApprovalColumnIndex(table);
    const rows = [...table.querySelectorAll('tbody tr, tr')].filter((r) => !r.querySelector('th'));
    const entries = [];
    for (const row of rows) {
      const btn = findLabRowWynikButton(row);
      if (!btn) continue;
      const cells = [...row.querySelectorAll('td')];
      const dateRaw = approvalColIdx >= 0 ? cells[approvalColIdx]?.textContent : '';
      entries.push({ btn, day: parseLabOrderDateOnly(dateRaw) });
    }
    if (!entries.length) return [];
    const maxDay = Math.max(...entries.map((e) => e.day));
    // Brak/nieparsowalna data zatwierdzenia — bezpieczniej wziąć wszystkie
    // dostępne zlecenia niż zgadywać, które jest „ostatnie”.
    if (maxDay <= 0) return entries.map((e) => e.btn);
    return entries.filter((e) => e.day === maxDay).map((e) => e.btn);
  }

  // \s w JS łapie też twardą spację ( ), a [ĄA]/[ÓO] pokrywa zapis bez
  // polskich znaków — dzięki temu test działa na SUROWYM textContent i nie
  // trzeba alokować znormalizowanego stringa dla każdego elementu strony.
  const RE_PODGLAD_WYNIKOW = /PODGL[ĄA]D\s+WYNIK[ÓO]W/i;

  function isPodgladWynikowHeadingEl(el) {
    return el.children.length === 0 && RE_PODGLAD_WYNIKOW.test(el.textContent || '');
  }

  function findPodgladWynikowHeading() {
    // Po kilku otwarciach w tej samej sesji na stronie mogą zostać STARE,
    // niewidoczne kopie tego nagłówka (Serum nie usuwa ich z DOM) — branie
    // pierwszej napotkanej (bez sprawdzenia widoczności) mogło trafiać na
    // martwą kopię i błędnie uznawać, że podgląd jest już zamknięty, mimo że
    // inna (nowsza) kopia była akurat widoczna na ekranie.
    //
    // WYDAJNOŚĆ: ta funkcja siedzi w pętli odpytywania (co kilkadziesiąt ms,
    // przy każdym zleceniu), a dawniej robiła querySelectorAll('*') po CAŁEJ
    // stronie i normalizowała textContent każdego liścia — to były tysiące
    // alokacji stringów na jedno sprawdzenie. Teraz: (1) trafienie z ostatniego
    // razu, jeśli wciąż pasuje, (2) tytuły okien span.h3_tytul (okno zamyka
    // div.div_close → uf_schowaj_div, czyli okno uf_pokaz_div, a to buduje
    // tytuł właśnie tak — źródło strony), (3) wąskie selektory. Dawny pełny
    // skan querySelectorAll('*') co 40 ms w czasie czekania na okno — usunięty.
    if (labHeadingCache?.isConnected && isPodgladWynikowHeadingEl(labHeadingCache) &&
        isOverlayElementVisible(labHeadingCache)) {
      return labHeadingCache;
    }

    let candidates = [...document.getElementsByClassName('h3_tytul')].filter(isPodgladWynikowHeadingEl);
    if (!candidates.length) candidates = [...document.querySelectorAll('span, td, div, b, font')].filter(isPodgladWynikowHeadingEl);

    const heading = candidates.find((el) => isOverlayElementVisible(el)) || candidates[candidates.length - 1] || null;
    labHeadingCache = heading;
    return heading;
  }

  function isResultsPopupTableEl(t) {
    // textContent zamiast innerText — innerText wymusza synchroniczny reflow
    // (przeglądarka musi przeliczyć układ strony), a tu liczy się wyłącznie
    // obecność słów w nagłówku tabeli.
    const headerRow = t.querySelector('tr');
    return normalizeLabText(headerRow?.textContent || '').toLowerCase().includes('nazwa parametru');
  }

  function findResultsPopupTable() {
    if (labPopupTableCache?.isConnected && isOverlayElementVisible(labPopupTableCache) &&
        isResultsPopupTableEl(labPopupTableCache)) {
      return labPopupTableCache;
    }

    const heading = findPodgladWynikowHeading();
    if (!heading) return null;
    let container = heading;
    for (let depth = 0; depth < 15 && container; depth++) {
      const candidates = [...container.querySelectorAll('table')].filter(isResultsPopupTableEl);
      const table = candidates.find((t) => isOverlayElementVisible(t)) || candidates[candidates.length - 1];
      if (table) {
        labPopupTableCache = table;
        return table;
      }
      container = container.parentElement;
    }
    return null;
  }

  function getResultsPopupSignature(table = findResultsPopupTable()) {
    if (!table) return '';
    const rows = table.rows?.length ? [...table.rows] : [...table.querySelectorAll('tr')];
    return rows.length + '|' + normalizeLabText(rows[rows.length - 1]?.textContent || '').slice(0, 60);
  }

  function formatLabDate(raw) {
    const m = normalizeLabText(raw).match(/^(\d{2})-(\d{2})-(\d{4})/);
    return m ? `${m[1]}.${m[2]}.${m[3]}` : '';
  }

  // tekst(el): innerText z okna podglądu (droga przez okno) albo
  // labTekstBezRenderu dla odpowiedzi pobranej w tle (3.196, szablon bez układu).
  const labInnerText = (el) => el?.innerText;

  function parseLabResultRow(row, tekst = labInnerText) {
    const cells = [...row.querySelectorAll('td')];
    if (cells.length < 8) return null; // wiersze nagłówka/sekcji mają <th> lub 1-2 <td>
    const nazwa = normalizeLabText(tekst(cells[0]));
    const jednostka = normalizeLabText(tekst(cells[1]));
    const normy = normalizeLabText(tekst(cells[2]));
    const wartosc = normalizeLabText(tekst(cells[3]));
    const czasWykonania = normalizeLabText(tekst(cells[6]));
    if (!nazwa || !wartosc) return null;
    return { nazwa, jednostka, normy, wartosc, czasWykonania };
  }

  // Przechodzi po wierszach tabeli podglądu, pamiętając nazwę bieżącej sekcji
  // (wiersze nagłówków paneli, np. „Badanie ogólne moczu (10045)”, mają mniej
  // niż 8 komórek i parseLabResultRow je pomija). Nazwa sekcji jest potrzebna,
  // żeby odróżnić parametry moczu od krwi — np. „Glukoza” z moczu nie może
  // wpaść do grupy glukoza/insulina z krwi.
  function extractLabResultRows(popupTable, tekst = labInnerText) {
    const out = [];
    let sekcja = '';
    for (const tr of popupTable.querySelectorAll('tr')) {
      const parsed = parseLabResultRow(tr, tekst);
      if (parsed) {
        out.push({ ...parsed, sekcja });
        continue;
      }
      const cells = tr.querySelectorAll('td');
      if (cells.length && cells.length < 4) {
        const text = normalizeLabText(tekst(tr));
        if (text) sekcja = text;
      }
    }
    return out;
  }

  // --- „Wklej ostatnie wyniki” W TLE (3.196) ---
  // Prośba użytkownika 18.12: przeskok na LABORATORIUM, okno PODGLĄD WYNIKÓW
  // i powrót na DANE WIZYTY (z przesłoną „Trwa przetwarzanie danych”) mocno
  // migają. Zrzut lab-wyniki-tlo-zrzut v1/v2 18.12.2026 (serum-struktura:
  // struktura/laboratorium.md, kod-serum/laboratorium-wyniki-2026-12-18.txt):
  //   przycisk „Wyniki”: <a href="javascript:f_wyniki_zlecenie_c(<idzlecenia>,<idpacjenta>);">
  //   f_wyniki_zlecenie_c(idzlecenia,idpacjenta) liczy parametry w chwili
  //     wywołania (#hid_zakladki_aktywna, uf_pobierz_nazwe_modulu()) i woła
  //     uf_ajax("ap_laboratorium_zlec_hl7_2.podglad_wynikow_wiele", …, "fr_f_wyniki_zlecenie_c(rTxt)"),
  //   fr_f_wyniki_zlecenie_c(rTxt) = uf_pokaz_div(rTxt,1,1,'Podgląd wyników')
  //     — samo okno, żadnych innych skutków (nic nie oznacza jako przejrzane),
  //   odpowiedź (0,65 s, 4,5 tys. zn.) to fragment HTML bez <script> z jedną
  //     table.wiersz_niski.przyklej: tr.tr_naglowek „Nazwa parametru | Jednostka |
  //     Wart. Ref. | Wynik | Znacznik | Wykonujący | Czas wykonania | Zatwierdzający |
  //     Akcja”, wiersze tr.tr_sekcja (zagnieżdżona table.tab_sekcja_nowa z nazwą
  //     sekcji) i wiersze wyników po 9 <td> — te same indeksy co w oknie,
  //   Serum samo wczytuje LABORATORIUM do UKRYTEJ zakładki zaraz po otwarciu
  //     wizyty (w obu zrzutach tabela była, choć nikt w zakładkę nie wchodził).
  // Wołamy KOPIĘ f_wyniki_zlecenie_c, w której jedyna zmiana to literał
  // callbacku — zapytanie identyczne z kliknięciem, odpowiedź trafia do nas,
  // okno się nie otwiera. Globalnych funkcji Serum nie podmieniamy (ręczne
  // „Wyniki” działa w tym czasie normalnie). Kod w stronie, bo eval i callback
  // z uf_ajax muszą być w kontekście strony; wynik wraca zdarzeniem jak przy
  // „Historii wizyt w tle”. Inny kod Serum niż znany kształt (brak literału,
  // argumenty nie-literały) → komunikat, a serum-ui idzie starą drogą przez okno.
  function labWynikiTloStronie() {
    if (window.__serumUiLabWynikiTlo) return;
    var RE_LIT = /(["'])fr_f_wyniki_zlecenie_c\(rTxt\)\1/g;
    var RE_WYW = /\bf_wyniki_zlecenie_c\s*\(([^()]*)\)/;
    var nr = 0;
    window.__serumUiLabWynikiOdp = function (rTxt, n) {
      try { document.dispatchEvent(new CustomEvent('serum-lab-wyniki-tlo', { detail: n + '\t' + rTxt })); } catch (e) {}
    };
    window.__serumUiLabWynikiTlo = function (kodPrzycisku) {
      var f = window.f_wyniki_zlecenie_c;
      if (typeof f !== 'function') return 'brak funkcji f_wyniki_zlecenie_c';
      var src = String(f);
      var lit = src.match(RE_LIT);
      if (!lit || lit.length !== 1) return 'inny kod f_wyniki_zlecenie_c (literał callbacku ' + (lit ? lit.length : 0) + '×)';
      var m = RE_WYW.exec(String(kodPrzycisku || ''));
      if (!m) return 'przycisk „Wyniki” bez wywołania f_wyniki_zlecenie_c(…)';
      var args = [];
      var czesci = m[1].split(',');
      for (var i = 0; i < czesci.length; i++) {
        var t = czesci[i].replace(/^\s+|\s+$/g, '');
        if (/^-?\d+$/.test(t)) args.push(Number(t));
        else if (/^'[^'\\]*'$|^"[^"\\]*"$/.test(t)) args.push(t.slice(1, -1));
        else if (!(t === '' && czesci.length === 1)) return 'argumenty „Wyniki” to nie same literały';
      }
      nr++;
      var kopia;
      try {
        kopia = (0, eval)('(' + src.replace(RE_LIT, '"__serumUiLabWynikiOdp(rTxt,' + nr + ')"') + ')');
      } catch (e) { return 'kopia f_wyniki_zlecenie_c: ' + (e && e.message || e); }
      try { kopia.apply(null, args); } catch (e) { return 'wywołanie kopii: ' + (e && e.message || e); }
      return 'OK ' + nr;
    };
  }

  wstrzyknijDoStrony(labWynikiTloStronie);

  const LAB_TLO_LIMIT_MS = 8000;
  const labTloOczekujace = new Map();

  document.addEventListener('serum-lab-wyniki-tlo', (e) => {
    const d = String(e.detail || '');
    const tab = d.indexOf('\t');
    const nr = Number(d.slice(0, tab));
    const gotowe = labTloOczekujace.get(nr);
    if (!gotowe) return; // po limicie czasu — poszliśmy już starą drogą
    labTloOczekujace.delete(nr);
    gotowe(d.slice(tab + 1));
  });

  // Podgląd wyników jednego zlecenia w tle → { rTxt, ms } albo { blad }.
  function labTloPobierz(btn, limitMs) {
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const kod = (btn.getAttribute('href') || '') + '\n' + (btn.getAttribute('onclick') || '');
    let stan;
    try {
      stan = typeof uw.__serumUiLabWynikiTlo === 'function' ? String(uw.__serumUiLabWynikiTlo(kod)) : 'brak kodu serum-ui w stronie';
    } catch (e) {
      stan = 'wyjątek: ' + (e?.message || e);
    }
    const m = /^OK (\d+)$/.exec(stan);
    if (!m) return Promise.resolve({ blad: stan });
    const nr = Number(m[1]);
    const t0 = Date.now();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        labTloOczekujace.delete(nr);
        resolve({ blad: 'brak odpowiedzi po ' + limitMs + 'ms' });
      }, limitMs);
      labTloOczekujace.set(nr, (rTxt) => {
        clearTimeout(timer);
        resolve({ rTxt, ms: Date.now() - t0 });
      });
    });
  }

  function tabelaWynikowZOdpowiedzi(rTxt) {
    // <template>: bez wykonywania skryptów, bez ładowania obrazków, bez układu.
    const tpl = document.createElement('template');
    tpl.innerHTML = rTxt;
    for (const t of tpl.content.querySelectorAll('table')) if (isResultsPopupTableEl(t)) return t;
    return null;
  }

  // Jak innerText dla treści tabeli podglądu, ale bez renderowania (w szablonie
  // innerText = textContent, a ten skleja słowa rozdzielone <br> i komórki):
  // <br>, komórki i bloki → odstęp, bez <script>/<style> i elementów
  // z display:none w style. Zrzut 18.12: 0 różnic pól względem innerText
  // wyrenderowanej kopii, ukrytych stylem elementów w komórkach brak.
  const RE_LAB_BLOK = /^(BR|TD|TH|TR|TBODY|TABLE|DIV|P|LI|UL|OL|H[1-6])$/;
  function labTekstBezRenderu(el) {
    if (!el) return '';
    let s = '';
    (function idz(n) {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { s += c.nodeValue; continue; }
        if (c.nodeType !== 1) continue;
        const tag = c.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || /display\s*:\s*none/i.test(c.getAttribute('style') || '')) continue;
        if (RE_LAB_BLOK.test(tag)) s += ' ';
        idz(c);
      }
    })(el);
    return s;
  }

  // Wszystkie zlecenia z najnowszego dnia równolegle; kolejność wyników = kolejność
  // przycisków. Jakikolwiek błąd → null (cała stara droga przez okno — Serum
  // wtedy samo pokaże ewentualny błąd serwera, jak przy kliknięciu).
  async function pobierzWynikiWTle(btns) {
    const t0 = Date.now();
    const odp = await Promise.all(btns.map((b) => labTloPobierz(b, LAB_TLO_LIMIT_MS)));
    const tabele = [];
    for (let i = 0; i < odp.length; i++) {
      const o = odp[i];
      const t = o.blad ? null : tabelaWynikowZOdpowiedzi(o.rTxt);
      if (!t) {
        dbg('modLabKopiujWyniki: w tle nie wyszło (zlecenie ' + (i + 1) + '/' + btns.length + ': ' +
          (o.blad || 'odpowiedź bez tabeli „Nazwa parametru”, ' + o.rTxt.length + ' zn.') + ') — okno PODGLĄD WYNIKÓW jak dawniej');
        return null;
      }
      tabele.push(t);
    }
    dbg('modLabKopiujWyniki: w tle ' + btns.length + ' zlecenie/zleceń w ' + (Date.now() - t0) + 'ms (' +
      odp.map((o) => o.ms + 'ms/' + o.rTxt.length + ' zn.').join(', ') + ')');
    return tabele;
  }

  function isUrineLabRow(row) {
    // Tylko rzeczownikowe formy „mocz/moczu/moczem” (próbka moczu), a nie
    // przymiotnik „moczowy” — sekcja „Kwas moczowy (…)” to biochemia krwi
    // i ma zostać z resztą wyników, nie w bloku badania moczu.
    return /\bmocz(u|em)?\b/i.test(row.sekcja || '');
  }

  // Próba zamknięcia „PODGLĄD WYNIKÓW” (i towarzyszącego mu wyszarzonego tła)
  // po skopiowaniu danych. Tło okazało się elementem WCZEŚNIEJ obecnym na
  // stronie (Serum tylko je przełącza), a nie nowo wstawianym węzłem — próba
  // ukrycia go „na siłę” zostawiała je zablokowane na stałe. Klawisz Escape
  // też odpadł — zamykał całe okno „Edycja wizyty” (ryzyko utraty
  // niezapisanych zmian), a nie tylko podgląd wyników.
  function isPodgladWynikowStillOpen() {
    const heading = findPodgladWynikowHeading();
    return Boolean(heading && isOverlayElementVisible(heading));
  }

  async function tryClosePodgladWynikow() {
    if (!isPodgladWynikowStillOpen()) {
      dbg('modLabKopiujWyniki: „PODGLĄD WYNIKÓW” już niewidoczny — nic do zamykania');
      return true;
    }

    // Escape USUNIĘTE — zamykało całe okno „Edycja wizyty” (ryzyko utraty
    // niezapisanych zmian w wizycie). Kliknięcie w nagłówek też nie działało —
    // to zwykły <span> z tytułem, a prawdziwe zamknięcie to osobny
    // <div class="div_close" onclick=";if(uf_czy_schowac){uf_schowaj_div();}">
    // (znaleziony przez inspektor DOM). Wołamy uf_schowaj_div() wprost przez
    // unsafeWindow, pomijając warunek uf_czy_schowac — ta funkcja jest
    // generyczna dla całego systemu pokaż/schowaj „uf_” i nie rusza okna
    // „Edycja wizyty”.
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (typeof uw.uf_schowaj_div === 'function') {
      try {
        uw.uf_schowaj_div();
      } catch (e) {
        dbg('modLabKopiujWyniki: błąd wywołania uf_schowaj_div(): ' + e);
      }
      // Dawniej sztywne `await sleepMs(200)` — czyli zawsze pełne 0,2 s na
      // KAŻDE zlecenie, nawet gdy okno znikało od razu. Teraz sprawdzamy w
      // kółko i ruszamy dalej, gdy tylko faktycznie się zamknie.
      if (await waitUntilPodgladZamkniety(400)) {
        dbg('modLabKopiujWyniki: zamknięto „PODGLĄD WYNIKÓW” przez uf_schowaj_div()');
        return true;
      }
    } else {
      dbg('modLabKopiujWyniki: uf_schowaj_div niedostępna, próbuję kliknąć div.div_close');
    }

    const closeBtn = document.querySelector('div.div_close[onclick*="uf_schowaj_div"]');
    closeBtn?.click();
    if (await waitUntilPodgladZamkniety(400)) {
      dbg('modLabKopiujWyniki: zamknięto „PODGLĄD WYNIKÓW” kliknięciem w div.div_close');
      return true;
    }

    dbg('modLabKopiujWyniki: nie udało się automatycznie zamknąć „PODGLĄD WYNIKÓW” — trzeba ręcznie');
    return false;
  }

  function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitUntilPodgladZamkniety(timeoutMs) {
    const start = Date.now();
    for (;;) {
      if (!isPodgladWynikowStillOpen()) return true;
      if (Date.now() - start > timeoutMs) return false;
      await sleepMs(LAB_POLL_MS);
    }
  }

  // Odstęp odpytywania zszedł ze 150 ms na 40 ms: samo sprawdzenie jest teraz
  // tanie (pamięć podręczna nagłówka/tabeli zamiast skanu całej strony), a to
  // właśnie ziarnistość odpytywania była stałym „podatkiem” doliczanym do
  // KAŻDEGO zlecenia — średnio pół odstępu zmarnowanego czekania.
  const LAB_POLL_MS = 40;

  function waitForResultsPopup(beforeSig, timeoutMs) {
    return new Promise((resolve) => {
      const start = Date.now();
      const check = () => {
        // Jedno wyszukanie na iterację — dawniej getResultsPopupSignature()
        // szukało tabeli DRUGI raz, dublując najdroższą część sprawdzenia.
        const table = findResultsPopupTable();
        if (table && isOverlayElementVisible(table)) {
          const sig = getResultsPopupSignature(table);
          if (sig && sig !== beforeSig) {
            resolve(table);
            return;
          }
        }
        if (Date.now() - start > timeoutMs) {
          // Zwróć to, co jest widoczne — mogą to być te same wyniki co poprzednio (nic nowego od ostatniego razu).
          resolve(table && isOverlayElementVisible(table) ? table : null);
          return;
        }
        setTimeout(check, LAB_POLL_MS);
      };
      check();
    });
  }

  // Po skopiowaniu wyników od razu przenosimy lekarza na zakładkę DANE WIZYTY
  // i wklejamy treść do BADANIA PRZEDMIOTOWEGO — to jedyne, co i tak robił
  // ręcznie po każdym kliknięciu „Skopiuj ostatnie wyniki” (dziś „Wklej ostatnie wyniki”).
  async function przelaczNaDaneWizyty(timeoutMs) {
    const zakladka = document.getElementById('wize_zakladka_biezaca');
    if (zakladka && !/topTabsActive/.test(zakladka.className || '')) {
      // Klikamy WYŁĄCZNIE gdy zakładka nie jest już aktywna — powtórny klik
      // każe Serum przeładować sekcję wizyty.
      zakladka.click();
    } else if (!zakladka) {
      // Zakładki nie ma w DOM (inny układ ekranu) — ostatnia deska ratunku.
      const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
      try { uw.wize_f_zmien_typ_wizyty('biezaca', ''); } catch (_) {}
    }

    const start = Date.now();
    for (;;) {
      const opis = document.getElementById('wizb_opis_w');
      if (opis && isOverlayElementVisible(opis)) return opis;
      if (Date.now() - start > timeoutMs) return null;
      await sleepMs(LAB_POLL_MS);
    }
  }

  function wklejDoBadaniaPrzedmiotowego(opis, text) {
    const stara = opis.value || '';
    // Drugi klik w przycisk nie ma dokładać tych samych wyników jeszcze raz.
    if (stara.includes(text.trim())) return 'duplikat';

    const nowa = stara.trim() ? stara.replace(/\s+$/, '') + '\n\n' + text : text;

    // Natywny setter + zdarzenia — tak samo jak w polu WYWIAD. Bez „change”
    // Serum nie ustawia alt='T' na polu i potrafi nie zapisać wklejonej treści.
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(opis, nowa);
    else opis.value = nowa;
    opis.dispatchEvent(new Event('input', { bubbles: true }));
    opis.dispatchEvent(new Event('change', { bubbles: true }));

    opis.focus({ preventScroll: true });
    try { opis.setSelectionRange(nowa.length, nowa.length); } catch (_) {}
    opis.scrollTop = opis.scrollHeight;
    return 'wklejono';
  }

  // opcje (3.190, przycisk „Wklej ostatnie wyniki”): table — tabela zleceń
  // już znaleziona w sekcji LABORATORIUM wizyty, anchorRect — skąd dymki,
  // wynikiWTle (3.196) — tabele wyników pobrane w tle, po jednej na zlecenie
  // z najnowszego dnia (wtedy bez okna PODGLĄD WYNIKÓW).
  async function runKopiujOstatnieWyniki(opcje) {
    if (labCopyRunning) return;
    labCopyRunning = true;
    const tStart = Date.now();
    const anchorRect = opcje?.anchorRect;

    try {
      const table = opcje?.table || findLabOrdersTable();
      if (!table) {
        showToast('Nie znaleziono listy zleceń laboratoryjnych', { anchorRect });
        return;
      }

      const wynikiBtns = findLatestWynikiButtons(table);
      if (!wynikiBtns.length) {
        showToast('Brak dostępnych wyników do skopiowania', { anchorRect });
        return;
      }

      const allRows = [];
      let headerDate = '';
      let closedAll = true;
      let openedAny = false;

      const dodajWiersze = (rowsZTabeli, i) => {
        const rows = rowsZTabeli.filter((row) => !shouldExcludeLabResult(row));

        // Badanie moczu dostaje własny „batch” (osobny blok w tekście — sekcje
        // rozdziela pusty wiersz) i flagę bezGrupy, żeby grupowanie wyników
        // (np. glukoza/insulina) nie wyciągało parametrów moczu z ich bloku.
        let subBatch = 0;
        let prevUrine = null;
        for (const row of rows) {
          const urine = isUrineLabRow(row);
          if (prevUrine !== null && urine !== prevUrine) subBatch++;
          prevUrine = urine;
          allRows.push({ ...row, collectOrder: allRows.length, batchId: i + ':' + subBatch, bezGrupy: urine });
        }
        if (!headerDate) headerDate = rows.map((r) => formatLabDate(r.czasWykonania)).find(Boolean) || '';
      };

      const wTle = opcje?.wynikiWTle;
      if (wTle) {
        openedAny = true;
        wTle.forEach((tab, i) => dodajWiersze(extractLabResultRows(tab, labTekstBezRenderu), i));
      }

      for (let i = 0; !wTle && i < wynikiBtns.length; i++) {
        if (!wynikiBtns[i]?.isConnected) continue;

        const beforeSig = getResultsPopupSignature();
        dbg('modLabKopiujWyniki: klik przycisku „Wyniki” ' + (i + 1) + '/' + wynikiBtns.length);
        const tKlik = Date.now();
        wynikiBtns[i].click();

        const popupTable = await waitForResultsPopup(beforeSig, 8000);
        const msOtwarcie = Date.now() - tKlik;
        if (!popupTable) {
          dbg('modLabKopiujWyniki: nie doczekano się „PODGLĄD WYNIKÓW” po 8000ms (zlecenie ' + (i + 1) + ')');
          continue;
        }
        openedAny = true;

        dodajWiersze(extractLabResultRows(popupTable), i);

        const tZamkniecie = Date.now();
        const closed = await tryClosePodgladWynikow();
        closedAll = closedAll && closed;
        // Pomiar per zlecenie — żeby przy kolejnym „trwa za długo” log od razu
        // pokazał, czy czas zjada Serum (otwieranie/zamykanie okna), czy nasz
        // kod (odczyt tabeli).
        dbg(
          'modLabKopiujWyniki: zlecenie ' + (i + 1) + '/' + wynikiBtns.length +
          ' — otwarcie ' + msOtwarcie + 'ms, odczyt ' + (tZamkniecie - tKlik - msOtwarcie) +
          'ms, zamknięcie ' + (Date.now() - tZamkniecie) + 'ms'
        );
      }

      if (!openedAny) {
        showToast('Nie udało się otworzyć podglądu wyników', { anchorRect });
        return;
      }
      if (!allRows.length) {
        showToast('Podgląd wyników nie zawiera żadnych parametrów', { anchorRect });
        return;
      }

      const body = buildLabResultsBody(allRows);
      // ACR z albuminy i kreatyniny w moczu — w samym tekście (3.165), bo
      // wstawienie niżej nie jest wklejeniem i wyzwalacz z 'input' go pomija.
      const text = dopiszAcrDoWynikow(headerDate ? `${headerDate}\n\n${body}` : body);

      copyTextToClipboard(text);
      dbg(
        'modLabKopiujWyniki: skopiowano ' + allRows.length + ' parametrów z ' + wynikiBtns.length +
        ' zlecenia/zleceń (' + (headerDate || 'brak daty') + ', ' + (wTle ? 'w tle' : 'przez okno') + ') w ' + (Date.now() - tStart) + 'ms'
      );

      const opis = await przelaczNaDaneWizyty(4000);
      const stan = opis ? wklejDoBadaniaPrzedmiotowego(opis, text) : 'brak-pola';
      dbg('modLabKopiujWyniki: BADANIE PRZEDMIOTOWE — ' + stan);

      const komunikat =
        stan === 'wklejono' ? 'Wklejono wyniki' + (headerDate ? ' z ' + headerDate : '') :
        stan === 'duplikat' ? 'Te wyniki już są w BADANIU PRZEDMIOTOWYM (schowek uzupełniony)' :
        'Skopiowano do schowka — nie znalazłem pola BADANIE PRZEDMIOTOWE';
      showToast(
        komunikat + (closedAll ? '' : ' (zamknij podgląd ręcznie)'),
        { anchorRect: opis?.getBoundingClientRect() || anchorRect }
      );
    } finally {
      labCopyRunning = false;
    }
  }

  // --- „Wklej ostatnie wyniki” nad zakładką LABORATORIUM (3.190) ---
  // Prośba użytkownika 17.12: zamiast LABORATORIUM → „Skopiuj ostatnie
  // wyniki” jeden klik z każdej zakładki wizyty. Przycisk otwiera zakładkę
  // LABORATORIUM (klik w a#wize_zakladka_laboratorium — Serum przy pierwszym
  // wejściu ładuje sekcję: wize_f_zmien_typ_wizyty → wiz_f_sekcja_laboratorium,
  // gdy #wize_sekcja_laboratorium jest pusta), czeka na tabelę zleceń i
  // przekazuje ją do runKopiujOstatnieWyniki, który jak dotąd wraca na
  // DANE WIZYTY i wkleja wyniki do BADANIA PRZEDMIOTOWEGO.
  // Od 3.196 najpierw W TLE (pobierzWynikiWTle): lista z ukrytej zakładki,
  // wyniki bez okna, bez przełączania zakładek — na DANE WIZYTY nic nie miga.
  // Droga przez zakładkę i okno zostaje jako awaryjna.
  let labWklejBtnEl = null;
  const LAB_WKLEJ_LIMIT_MS = 10000;

  // Tylko tabela z sekcji wizyty — #tab_zlecenia_lab bywa też w podsumowaniu
  // pacjenta (struktura/laboratorium.md), a getElementById dałby pierwszą.
  function tabelaZlecenWizyty() {
    const t = document.getElementById('wize_sekcja_laboratorium')?.querySelector('table[id="tab_zlecenia_lab"]');
    return t && isLabOrdersTable(t) ? t : null;
  }

  async function otworzZakladkeLaboratorium(timeoutMs) {
    const zakladka = document.getElementById('wize_zakladka_laboratorium');
    if (!zakladka) return null;
    const bylaWczytana = !!tabelaZlecenWizyty();
    // Klik tylko w nieaktywną zakładkę — jak przy DANE WIZYTY.
    if (!/topTabsActive/.test(zakladka.className || '')) zakladka.click();
    const start = Date.now();
    for (;;) {
      const t = tabelaZlecenWizyty();
      if (t && isOverlayElementVisible(t)) {
        if (bylaWczytana) return t;
        // Świeżo wczytaną tabelę Serum potrafi zaraz podmienić (przyklejony
        // nagłówek, lab-diag 17.11: dodana i usunięta w tej samej chwili) —
        // bierzemy ją dopiero, gdy chwilę przetrwa.
        await sleepMs(300);
        if (tabelaZlecenWizyty() === t && t.isConnected) return t;
      }
      if (Date.now() - start > timeoutMs) return null;
      await sleepMs(LAB_POLL_MS);
    }
  }

  // Lista zleceń BEZ przełączania zakładki (3.196). Serum samo wczytuje
  // LABORATORIUM do ukrytej #wize_sekcja_laboratorium zaraz po otwarciu wizyty
  // (zrzut 18.12), więc zwykle tabela już jest. Gdy jeszcze nie —
  // wiz_f_sekcja_laboratorium('N'), czyli to, co Serum woła przy wejściu
  // w zakładkę, z 'N' = bez przesłony (f_wiz_przeslona('N') → brak komunikatu;
  // gdy wczytywanie już trwa, pobieram="T", funkcja sama nic nie robi),
  // i czekamy, aż tabela przetrwa 300 ms bez podmiany (przyklejony nagłówek).
  async function listaZlecenWTle(timeoutMs) {
    const gotowa = tabelaZlecenWizyty();
    if (gotowa) return gotowa;
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (typeof uw.wiz_f_sekcja_laboratorium !== 'function') return null;
    try {
      uw.wiz_f_sekcja_laboratorium('N');
    } catch (e) {
      dbg('modLabWklejWyniki: wiz_f_sekcja_laboratorium(\'N\') — wyjątek ' + (e?.message || e));
      return null;
    }
    const start = Date.now();
    for (;;) {
      if (Date.now() - start > timeoutMs) return null;
      const t = tabelaZlecenWizyty();
      if (t) {
        await sleepMs(300);
        if (tabelaZlecenWizyty() === t && t.isConnected) return t;
      } else {
        await sleepMs(LAB_POLL_MS);
      }
    }
  }

  // W trakcie pracy w tle nic się nie przełącza, więc znak, że klik zadziałał,
  // daje sam przycisk (przygaszony, kursor „w toku”) — bez zmiany tekstu,
  // żeby nie zmieniać szerokości i położenia.
  function przyciskWklejWToku(wToku) {
    const b = labWklejBtnEl;
    if (!b) return;
    b.style.opacity = wToku ? '0.55' : '';
    b.style.cursor = wToku ? 'progress' : 'pointer';
  }

  async function runWklejOstatnieWyniki() {
    if (labCopyRunning) return;
    const anchorRect = labWklejBtnEl?.getBoundingClientRect();
    const tStart = Date.now();
    labCopyRunning = true;
    przyciskWklejWToku(true);
    let table = null;
    let wynikiWTle = null;
    try {
      try {
        table = await listaZlecenWTle(LAB_WKLEJ_LIMIT_MS);
        if (table) {
          const btns = findLatestWynikiButtons(table);
          // Bez zleceń z wynikami komunikat da runKopiujOstatnieWyniki — bez otwierania zakładki.
          if (btns.length) {
            wynikiWTle = await pobierzWynikiWTle(btns);
            if (!wynikiWTle) table = null;
          }
        } else {
          dbg('modLabWklejWyniki: lista zleceń nie wczytała się w tle po ' + (Date.now() - tStart) + 'ms — otwieram zakładkę');
        }
        // Droga awaryjna (do 3.195 jedyna): zakładka LABORATORIUM + okno PODGLĄD WYNIKÓW.
        if (!table) table = await otworzZakladkeLaboratorium(LAB_WKLEJ_LIMIT_MS);
      } finally {
        labCopyRunning = false;
      }
      if (!table) {
        dbg('modLabWklejWyniki: brak tabeli zleceń w LABORATORIUM po ' + (Date.now() - tStart) + 'ms');
        showToast('Nie udało się otworzyć listy zleceń LABORATORIUM', { anchorRect });
        return;
      }
      dbg('modLabWklejWyniki: LABORATORIUM gotowe w ' + (Date.now() - tStart) + 'ms' + (wynikiWTle ? ' (w tle)' : ''));
      await runKopiujOstatnieWyniki({ table, anchorRect, wynikiWTle });
    } finally {
      przyciskWklejWToku(false);
    }
  }

  // Czy nad oknem wizyty jest inne okno Serum. Bez sprawdzania pikseli
  // (3.190.0–3.190.1 robiły elementsFromPoint pod zakładką): piksel łapał
  // dymki tooltipa jQuery UI (przycisk znikał po najechaniu) i przesłonę
  // komunikatu wczytywania #_uf_przeslona_komunikat — „Trwa przetwarzanie
  // danych” przy każdym powrocie na DANE WIZYTY (f_wiz_pobierz_js →
  // uf_ajax_js z komunikatem), stąd miganie przy przełączaniu zakładek.
  // Ta sama lekcja co mini-paginacja 3.174: okna uf_pokaz_div po poziomie
  // uf_p_poziom_div (okno wizyty to _uf_przegladarkaN, poziom N; komunikat
  // wczytywania poziomu nie zmienia), okna serum2 po div.popup-window.show.
  // Zwraca opis zasłaniającego okna albo ''.
  function oknoSerumNadWizyta(zakladka) {
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const poziom = Number(uw.uf_p_poziom_div);
    const m = /^_uf_przegladarka(\d+)$/.exec(zakladka.closest('.przegladarka')?.id || '');
    const poziomWizyty = m ? Number(m[1]) : 1;
    if (poziom > poziomWizyty) return 'okno Serum poziomu ' + poziom + ' (wizyta ' + poziomWizyty + ')';
    for (const p of pokazanePopupy()) {
      if (isOverlayElementVisible(p)) return 'div#' + (p.id || '?') + '.popup-window';
    }
    return '';
  }

  let labWklejZaslonaLog = '';

  function modLabWklejWyniki() {
    const zakladka = document.getElementById('wize_zakladka_laboratorium');
    const widoczna = zakladka && !mierz('lab:oknoRecept', oknoReceptOtwarte) &&
      isOverlayElementVisible(zakladka);
    // W trakcie kopiowania drogą awaryjną okno PODGLĄD WYNIKÓW (poziom 2)
    // otwieramy i zamykamy sami — przycisk zostaje, zamiast migać przy każdym zleceniu.
    // Tak samo niewidoczny słownik produktów dodatkowych (3.199, poziom 2 przez ~0,8 s).
    const zaslona = widoczna && !labCopyRunning && !procDodUkryty
      ? mierz('lab:wklejZaslona', () => oknoSerumNadWizyta(zakladka)) : '';
    // Log tylko przy zmianie przyczyny — gdyby przycisk znikał bez powodu,
    // od razu widać, CO uznaliśmy za okno na wierzchu.
    if (zaslona !== labWklejZaslonaLog) {
      labWklejZaslonaLog = zaslona;
      if (zaslona) dbg('modLabWklejWyniki: nad wizytą ' + zaslona + ' — chowam przycisk');
    }
    if (!widoczna || zaslona) {
      labWklejBtnEl?.remove();
      labWklejBtnEl = null;
      return;
    }
    const rect = zakladka.getBoundingClientRect();

    if (!labWklejBtnEl?.isConnected) {
      labWklejBtnEl = document.createElement('button');
      labWklejBtnEl.id = 'serum-ui-lab-wklej-btn';
      labWklejBtnEl.type = 'button';
      labWklejBtnEl.textContent = 'Wklej ostatnie wyniki';
      // Bez title: tooltip jQuery UI Serum dokładałby dymek pod przyciskiem.
      labWklejBtnEl.style.cssText = [
        'position:absolute', 'z-index:2147483000', 'padding:2px 8px',
        'background:#e07b00', 'color:#fff', 'border:none', 'border-radius:4px',
        'font:600 11px/1.3 system-ui, sans-serif', 'cursor:pointer', 'white-space:nowrap',
        'box-shadow:0 1px 4px rgba(0,0,0,.35)',
      ].join(';');
      labWklejBtnEl.addEventListener('click', () => runWklejOstatnieWyniki());
      document.body.appendChild(labWklejBtnEl);
    }

    // Nad zakładką, wyśrodkowany względem niej, 4 px odstępu.
    const btn = labWklejBtnEl;
    setStyleIfChanged(btn, 'top', Math.round(rect.top + window.scrollY - btn.offsetHeight - 4) + 'px');
    setStyleIfChanged(btn, 'left', Math.round(rect.left + window.scrollX + (rect.width - btn.offsetWidth) / 2) + 'px');
  }

  // --- ZLECENIE (laboratorium): „Zapisz i drukuj” (3.137) ---
  // Dane: zlecenie-diag 09.11 (~/serum-audyt/zlecenie-diag.js). Pasek okna
  // ZLECENIE (div.przegladarka, span.h3_tytul#zlecenie) to td.ll z
  //   <a href="javascript:f_zapisz_zlecenie(id,'');" class="a_akc" name="przycisk_zapisz_zlecenie_lab">Zapisz</a>
  //   <a class="a_akc" href="javascript:f_dodaj_pers_zewn();">Dodaj pers. zew</a>
  // Po „Zapisz” Serum SAMO otwiera podgląd: po ~300 ms (zapisz →
  // zapisz_drugi_poziom) w tym samym oknie pojawia się iframe#wydruka z
  // /pdf/wydruk_xml_fo/Skierowanie do laboratorium.pdf?fo=…skierowanie_lab_male.
  // PDF (Apache FOP 0.95): strony 281×595 pt = 99×210 mm (⅓ A4), wektorowy,
  // tyle stron, ile wymaga lista badań.
  // Okna drukowania przeglądarki nie da się ustawić z zewnątrz: „Strony na
  // kartkę” Firefox 159 nie zapamiętuje w ogóle (print.js:
  // _nonFlaggedUpdatePreviewSettings — bez preferencji), a ramka z PDF-em
  // jest dla strony niedostępna. Dlatego układ powstaje w samym dokumencie
  // do druku: strony PDF-a rysuje pdf.js (dołączony jako @resource, ładowany
  // dopiero przy pierwszym kliknięciu), a o układzie decyduje CSS według
  // papieru wybranego w oknie drukowania (zapytanie @media liczone dla
  // obszaru strony): papier szeroki na dwie strony (A4, Letter) → dwie strony
  // obok siebie w skali ~1:1; węższy (koperta DL w M209dw) → jedna na kartkę.
  // W oknie drukowania nic nie trzeba zmieniać — zostaje „Drukuj”/Enter.
  const ZD_DPI = 600;                 // rozdzielczość rastra stron (test: ~/serum-audyt/test-druk)
  const ZD_PODGLAD_LIMIT_MS = 20000;  // tyle czekamy na podgląd po „Zapisz”
  let zdPraca = false;
  let zdPdfjs = null;                 // { ramka, obietnica } — pdf.js w czystej ramce (raz na stronę)
  let zdRamkaDruku = null;

  function zdZaladujPdfjs() {
    // Ramkę mógł usunąć ktoś inny (np. podmiana treści przez Serum) — wtedy
    // jej świat JS przepadł razem z pdf.js i trzeba go postawić od nowa.
    if (zdPdfjs && zdPdfjs.ramka?.isConnected) return zdPdfjs.obietnica;
    zdPdfjs?.ramka?.remove();
    const ramka = document.createElement('iframe');
    zdPdfjs = { ramka, obietnica: null };
    zdPdfjs.obietnica = new Promise((resolve) => {
      const t0 = performance.now();
      // pdf.js działa w osobnej, pustej ramce (about:blank, ta sama domena),
      // a nie w świecie strony: Prototype.js Serum dopisuje do Array.prototype
      // wyliczalne metody (each, collect, …) i podmienia Array.from/entries,
      // a „worker” pdf.js odmawia wtedy pracy („The `Array.prototype` contains
      // unexpected enumerable properties” — 09.11, pierwszy prawdziwy wydruk).
      // Pusta ramka ma własne, czyste Array/Object/Promise; jej Function
      // wykonuje kod pdf.js z globalThis = okno ramki.
      // Oba pliki pdf.js to UMD: z podanym `module` oddają eksport, a przy
      // okazji przypisują globalThis.pdfjsLib / globalThis.pdfjsWorker (tu:
      // w ramce). Z globalThis.pdfjsWorker pdf.js 3.11 pracuje w wątku
      // głównym (PDFWorker._mainThreadWorkerMessageHandler) — bez Workera
      // i adresów blob:, których zachowanie zależy od kontekstu menedżera
      // skryptów. Przy 1–3 stronach 99×210 mm to bez znaczenia.
      ramka.setAttribute('aria-hidden', 'true');
      ramka.tabIndex = -1;
      ramka.style.cssText = 'position:fixed;left:-10px;top:-10px;width:0;height:0;border:0;visibility:hidden';
      document.documentElement.appendChild(ramka);
      const okno = ramka.contentWindow;
      const wykonaj = (nazwa) => {
        const kod = GM_getResourceText(nazwa);
        if (!kod) throw new Error('brak zasobu @resource ' + nazwa);
        const m = { exports: {} };
        new okno.Function('module', 'exports', kod + '\n//# sourceURL=serum-ui-' + nazwa + '.js')(m, m.exports);
        return m.exports;
      };
      wykonaj('pdfjsWorker');
      const pdfjs = wykonaj('pdfjsLib');
      dbg('zapiszDrukuj: pdf.js ' + pdfjs.version + ' wczytany (czysta ramka) w ' + Math.round(performance.now() - t0) + ' ms');
      resolve({ pdfjs, okno });
    });
    zdPdfjs.obietnica.catch(() => { ramka.remove(); if (zdPdfjs?.ramka === ramka) zdPdfjs = null; });
    return zdPdfjs.obietnica;
  }

  // >>> druk-uklad (test: ~/serum-audyt/test-druk/uruchom.sh wycina blok od ZD_DPI do zdPodgladyWidoczne)
  // Strony PDF → obrazy PNG w rozdzielczości `dpi`, przycięte do treści + ZD_ZAPAS_MM.
  // Zwraca adresy blob:, wymiary strony w mm i `tresc` — położenie wycinka na stronie (mm).
  // `lib` = { pdfjs, okno } z zdZaladujPdfjs: dane i płótna powstają w świecie
  // ramki pdf.js (jego `instanceof Uint8Array` nie uzna tablicy ze strony).
  const ZD_ZAPAS_MM = 3; // biały margines zostawiany wokół treści (cicha strefa kodów)
  async function zdRenderujStrony(lib, dane, dpi) {
    const { pdfjs, okno } = lib;
    const bajty = new okno.Uint8Array(dane.length);
    bajty.set(dane);
    const doc = await pdfjs.getDocument({ data: bajty, isEvalSupported: false, verbosity: 0 }).promise;
    const strony = [];
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const vp1 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: dpi / 72 });
        const c = okno.document.createElement('canvas');
        c.width = Math.ceil(vp.width);
        c.height = Math.ceil(vp.height);
        const ctx = c.getContext('2d', { alpha: false });
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise;
        page.cleanup();
        // Odcięcie białych marginesów na płótnie (nie w CSS: obraz wystający
        // poza ramkę jest dla dzielenia na kartki jedną całością i Brave/Firefox
        // spychają go na następną kartkę — test 16.11).
        const t = zdObszarTresci(okno, c) || { x0: 0, y0: 0, x1: 1, y1: 1 };
        const zap = ZD_ZAPAS_MM / 25.4 * dpi;
        const sx = Math.max(0, Math.floor(t.x0 * c.width - zap)), sy = Math.max(0, Math.floor(t.y0 * c.height - zap));
        const sw = Math.min(c.width, Math.ceil(t.x1 * c.width + zap)) - sx, sh = Math.min(c.height, Math.ceil(t.y1 * c.height + zap)) - sy;
        let wyc = c;
        if (sw < c.width || sh < c.height) {
          wyc = okno.document.createElement('canvas');
          wyc.width = sw; wyc.height = sh;
          wyc.getContext('2d', { alpha: false }).drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
          c.width = c.height = 0;
        }
        const blob = await new Promise((r) => wyc.toBlob(r, 'image/png'));
        wyc.width = wyc.height = c.width = c.height = 0; // zwolnij pamięć płótna od razu
        const mm = 25.4 / dpi;
        strony.push({ url: URL.createObjectURL(blob), wMm: vp1.width / 72 * 25.4, hMm: vp1.height / 72 * 25.4, bajty: blob.size,
          tresc: { x0: sx * mm, y0: sy * mm, x1: (sx + sw) * mm, y1: (sy + sh) * mm } });
      }
    } finally {
      doc.destroy();
    }
    return strony;
  }

  // Prostokąt treści strony (ułamki szerokości/wysokości) albo null dla pustej.
  // Szukane na kopii zmniejszonej 4× (wygładzanie „high” uśrednia, więc cienkie
  // kreski zostają szare, nie znikają) — pełne getImageData 600 dpi to ~46 MB.
  function zdObszarTresci(okno, c) {
    const w = Math.ceil(c.width / 4), h = Math.ceil(c.height / 4);
    const m = okno.document.createElement('canvas');
    m.width = w; m.height = h;
    const x = m.getContext('2d', { alpha: false, willReadFrequently: true });
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(c, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data;
    m.width = m.height = 0;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < h; y++) {
      for (let xx = 0; xx < w; xx++, i += 4) {
        if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) {
          if (xx < x0) x0 = xx;
          if (xx > x1) x1 = xx;
          if (y < y0) y0 = y;
          y1 = y;
        }
      }
    }
    return x1 < 0 ? null : { x0: x0 / w, y0: y0 / h, x1: (x1 + 1) / w, y1: (y1 + 1) / h };
  }

  // Dokument do druku. Para stron = .ark; czy para stoi obok siebie, czy
  // każda strona idzie na osobną kartkę, rozstrzyga @media według obszaru
  // strony. Pomiar sondą (test-druk, 09.11): obszar = papier minus marginesy
  // z okna drukowania, @page{margin} na to nie wpływa — Firefox z domyślnymi
  // 0,5″: A4 184×271 mm, DL 84×194 mm; Chromium (marginesy drukarki): A4
  // 197×271, DL 102×212. vh w ukrytej ramce Firefoksa = 0, więc wysokość
  // pilnują reguły max-height co 2 mm (najmniejsza pasująca wygrywa).
  // Podziały stron tylko między blokami (break-after), bez dzielenia flexa.
  // Gdy kartka mieści dwie strony obok siebie, a stron jest ≥ 2, @page
  // wymusza orientację poziomą (życzenie użytkownika 09.11). Zapytanie
  // liczy się dla papieru z okna drukowania (pionowe A4 → pasuje), więc
  // wąski papier (DL) zostaje pionowy. Firefox: print.js
  // _updatePrintPreview przejmuje orientację z @page i chowa przełącznik.
  // 3.145 (16.11, życzenie użytkownika — litery były za małe): białe marginesy
  // PDF są odcinane (zdRenderujStrony; tu wspólny prostokąt wycinków, więc
  // strony zachowują wzajemne położenie jak w oryginale), treść idzie w skali
  // 1:1, a pomniejszana jest tylko wtedy, gdy nie mieści się w obszarze;
  // na poziomej kartce każda strona stoi pośrodku swojej połówki — jak
  // „2 strony na kartkę” z przeglądarki PDF Firefoksa.
  function zdHtmlWydruku(strony, tytul) {
    const w = Math.max(...strony.map((s) => s.wMm));
    const h = Math.max(...strony.map((s) => s.hMm));
    let x0 = w, y0 = h, x1 = 0, y1 = 0; // wspólny prostokąt wycinków wszystkich stron
    for (const { tresc: t } of strony) {
      x0 = Math.min(x0, t.x0); y0 = Math.min(y0, t.y0);
      x1 = Math.max(x1, t.x1); y1 = Math.max(y1, t.y1);
    }
    const cw = x1 - x0, ch = y1 - y0;
    const proc = (v) => (v * 100).toFixed(3) + '%';
    const prog = (1.4 * cw).toFixed(1); // dwie obok siebie w skali ≥ 70%: A4 tak, DL i A5 nie
    let css = '.s{width:' + cw.toFixed(2) + 'mm;aspect-ratio:' + cw.toFixed(3) + '/' + ch.toFixed(3) + '}';
    for (let mm = Math.ceil(ch / 2) * 2 + 2; mm >= 60; mm -= 2) {
      css += '@media (max-height:' + mm + 'mm){.s{width:' + (cw * (mm - 3) / ch).toFixed(2) + 'mm}}';
    }
    // Orientacja pozioma z @page: zapytania @media liczą się wtedy (Brave,
    // cichy druk Firefoksa) dalej dla PIONOWEGO papieru z okna drukowania, więc
    // reguły max-height nie widzą niższej kartki. Wysokość poziomej kartki ≈
    // szerokość pionowej, stąd drugi zestaw ograniczeń liczony od min-width
    // (zapas 10 mm na różnice marginesów). Przy papierze już poziomym te
    // reguły nic nie zmieniają — rządzą max-height.
    const poziomo = strony.length > 1;
    let poziomoCss = '';
    if (poziomo) {
      for (let mm = Math.ceil(prog / 5) * 5; mm <= 300; mm += 5) {
        poziomoCss += '@media (min-width:' + mm + 'mm){.ark .s{max-width:min(50%,' + (cw * (mm - 10) / ch).toFixed(2) + 'mm)}}';
      }
    }
    let body = '';
    for (let i = 0; i < strony.length; i += 2) {
      body += '<div class="ark">';
      for (const { url, tresc: t } of strony.slice(i, i + 2)) {
        // Wycinek strony w jej miejscu wspólnego prostokąta (marginesy w % liczone od szerokości).
        body += '<div class="s"><img src="' + url + '" alt="" style="width:' + proc((t.x1 - t.x0) / cw) +
          ';margin-left:' + proc((t.x0 - x0) / cw) + ';margin-top:' + proc((t.y0 - y0) / cw) + '"></div>';
      }
      body += '</div>';
    }
    const esc = (t) => String(t).replace(/[&<>"]/g, (z) => '&#' + z.charCodeAt(0) + ';');
    return '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(tytul) + '</title><style>' +
      'html,body{margin:0;padding:0;background:#fff}' +
      '.ark{break-after:page}.ark:last-child{break-after:auto}' +
      '.s{max-width:100%;margin:0 auto;break-inside:avoid;overflow:hidden}' +
      '.s img{display:block;height:auto}' + css +
      '@media (max-width:' + prog + 'mm){.s{break-after:page}.ark:last-child .s:last-child{break-after:auto}}' +
      '@media (min-width:' + prog + 'mm){.ark{display:flex;justify-content:space-around;align-items:flex-start}.s{max-width:50%;margin:0;flex:none}' + (poziomo ? '@page{size:landscape}' : '') + '}' + poziomoCss +
      '</style></head><body>' + body + '</body></html>';
  }
  // <<< druk-uklad

  function zdPosprzataj() {
    if (!zdRamkaDruku) return;
    for (const u of zdRamkaDruku.urls) URL.revokeObjectURL(u);
    zdRamkaDruku.el.remove();
    zdRamkaDruku = null;
  }

  async function zdDrukuj(strony) {
    zdPosprzataj();
    const el = document.createElement('iframe');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    zdRamkaDruku = { el, urls: strony.map((s) => s.url) };
    await new Promise((r) => { el.addEventListener('load', r, { once: true }); el.srcdoc = zdHtmlWydruku(strony, 'Skierowanie do laboratorium'); document.body.appendChild(el); });
    const win = el.contentWindow;
    await Promise.all([...el.contentDocument.images].map((img) => img.decode()));
    // Sprzątanie dopiero po zamknięciu okna drukowania (afterprint) — wcześniej
    // usunięcie ramki przerwałoby wydruk. Następne zlecenie i tak sprząta.
    win.addEventListener('afterprint', () => {
      dbg('zapiszDrukuj: afterprint');
      zdPosprzataj();
      closePodgladWydruku();
    }, { once: true });
    win.focus();
    win.print();
  }

  function zdPodgladyWidoczne() {
    return wszystkieZId('wydruka').filter((f) => f.tagName === 'IFRAME' && /\/pdf\/.*skierowanie_lab/i.test(f.src) && isOverlayElementVisible(f));
  }

  async function zapiszIDrukuj(zapiszA) {
    if (zdPraca) return;
    zdPraca = true;
    const t0 = performance.now();
    const ms = () => Math.round(performance.now() - t0);
    const kroki = [];
    try {
      const lib = zdZaladujPdfjs(); // równolegle z zapisem w Serum
      lib.catch(() => {});
      // Tylko podgląd, który pojawi się PO kliknięciu (Serum otwiera go
      // w miejscu okna ZLECENIE, więc zwykle przed kliknięciem nie ma żadnego).
      const przed = new Set(zdPodgladyWidoczne());
      zapiszA.click();
      const ramka = await new Promise((resolve, reject) => {
        const iv = setInterval(() => {
          const f = zdPodgladyWidoczne().find((x) => !przed.has(x));
          if (f) { clearInterval(iv); resolve(f); }
          else if (performance.now() - t0 > ZD_PODGLAD_LIMIT_MS) { clearInterval(iv); reject(new Error('podgląd skierowania nie pojawił się w ' + ZD_PODGLAD_LIMIT_MS / 1000 + ' s (zlecenie niezapisane?)')); }
        }, 100);
      });
      kroki.push('podgląd ' + ms());
      // Ten sam adres co ramka podglądu: force-cache łapie jej odpowiedź
      // z pamięci podręcznej (odpowiedź jest buforowalna — zlecenie-diag).
      const odp = await fetch(ramka.src, { cache: 'force-cache', credentials: 'same-origin' });
      if (!odp.ok) throw new Error('PDF: HTTP ' + odp.status);
      const dane = new Uint8Array(await odp.arrayBuffer());
      const rt = performance.getEntriesByName(ramka.src).map((e) => e.initiatorType + ' ' + e.transferSize + ' B').join(', ');
      kroki.push('PDF ' + dane.length + ' B ' + ms() + ' (RT: ' + (rt || 'brak') + ')');
      const strony = await zdRenderujStrony(await lib, dane, ZD_DPI);
      kroki.push(strony.length + ' str. ' + strony.map((s) => s.wMm.toFixed(0) + '×' + s.hMm.toFixed(0) + ' mm/' + Math.round(s.bajty / 1024) + ' kB').join(', ') + ' ' + ms());
      dbg('zapiszDrukuj: ' + kroki.join(' → ') + ' ms → okno drukowania');
      await zdDrukuj(strony);
    } catch (e) {
      dbg('zapiszDrukuj: BŁĄD po ' + ms() + ' ms (' + kroki.join(' → ') + '): ' + (e?.stack || e));
      showToast('Zapisz i drukuj: ' + (e?.message || e), { durationMs: 8000 });
    } finally {
      zdPraca = false;
    }
  }

  function modZapiszDrukuj() {
    // getElementsByName — żywa lista, O(1) przy braku okna ZLECENIE.
    const lista = document.getElementsByName('przycisk_zapisz_zlecenie_lab');
    for (const zapiszA of lista) {
      const pasek = zapiszA.parentElement;
      if (!pasek || pasek.querySelector('a[data-serum-ui="zapisz-drukuj"]')) continue;
      if (!isOverlayElementVisible(zapiszA)) continue;
      const a = document.createElement('a');
      a.className = 'a_akc';
      a.href = '#';
      a.dataset.serumUi = 'zapisz-drukuj';
      a.textContent = 'Zapisz i drukuj';
      a.addEventListener('click', (e) => { e.preventDefault(); zapiszIDrukuj(zapiszA); });
      const dodajPers = pasek.querySelector('a[href^="javascript:f_dodaj_pers_zewn"]');
      pasek.insertBefore(a, dodajPers ? dodajPers.nextSibling : null);
      // Odstęp jak między przyciskami Serum (białe znaki między <a> w td.ll).
      pasek.insertBefore(document.createTextNode(' '), a);
      dbg('modZapiszDrukuj: dodano „Zapisz i drukuj” (' + (dodajPers ? 'po „Dodaj pers. zew”' : 'na końcu paska') + ')');
    }
  }

  // --- scheduler ---

  let uiTimer = null;

  // Log debugowania potrafił urywać się na wiele godzin bez ŻADNEGO nowego
  // wpisu, mimo dalszej normalnej pracy (wielokrotnie podpisywane e-recepty,
  // otwierane kolejne skierowania) — dowód, że CAŁY uiTick() przestawał się
  // uruchamiać, a nie tylko pojedynczy moduł. Bez try/catch wyjątek w
  // KTÓRYMKOLWIEK module (np. po jakiejś nietypowej zmianie DOM) przerywał
  // resztę tej iteracji po cichu (błąd tylko w konsoli), a kolejne wywołania
  // uiTick() z obserwatora/listenerów mogły trafiać na ten sam wyjątek za
  // każdym razem — więc żaden PÓŹNIEJSZY moduł (w tym modWynikiOperacji) nigdy
  // nie zdążał się wykonać. Owijamy każdy moduł osobno, żeby jeden zepsuty
  // nie blokował reszty, i logujemy wyjątek — żeby przy kolejnym takim
  // przypadku log pokazał REALNĄ przyczynę zamiast całkowitej ciszy.
  const UI_TICK_STEPS = [
    ['modPodpisElektroniczny', modPodpisElektroniczny],
    ['modWynikiOperacji', modWynikiOperacji],
    ['modWyslijSms', modWyslijSms],
    ['modSmsKody', modSmsKody],
    ['modPodpiszERecepte', modPodpiszERecepte],
    ['modPodpiszIpom', modPodpiszIpom],
    ['modIpomKarta', modIpomKarta],
    ['modWizSzablony', modWizSzablony],
    ['modIpomEtykieta', modIpomEtykieta],
    ['modIpomPorada', modIpomPorada],
    ['modEzlaPue', modEzlaPue],
    ['modEzlaPodpis', modEzlaPodpis],
    ['modEzlaOstrzezenieWyslij', modEzlaOstrzezenieWyslij],
    ['modPowodEdycji', modPowodEdycji],
    ['modLuxMed', modLuxMed],
    ['modIcd9Auto', modIcd9Auto],
    ['modWywiadFokusStart', modWywiadFokusStart],
    ['modProceduryDodatkowe', modProceduryDodatkowe],
    ['modDashboardNav', modDashboardNav],
    ['modHistoriaWizytFiltr', modHistoriaWizytFiltr],
    ['modLabWklejWyniki', modLabWklejWyniki],
    ['modLabWierszEdytuj', modLabWierszEdytuj],
    ['modIpomWierszEdytuj', modIpomWierszEdytuj],
    ['modLekiPrzepisaneSwieze', modLekiPrzepisaneSwieze],
    ['modPomiaryKopiuj', modPomiaryKopiuj],
    ['modTaliaZnacznik', modTaliaZnacznik],
    ['modZapiszDrukuj', modZapiszDrukuj],
    ['modPodgladWydrukuFokus', modPodgladWydrukuFokus],
    ['markPatientCells', markPatientCells],
    ['syncTopPager', syncTopPager],
  ];

  const uiTickErrLogged = new Set();

  // Lista wizyt (markPatientCells, mini-paginacja) i tabela zleceń
  // LABORATORIUM — szukane po miejscu w DOM, nie przelotem po tabelach strony.
  // Dane (zrzuty serum-diag 27.10–10.11, 41 stanów ekranu): lista wizyt to
  // ZAWSZE tabela bezpośrednio w div#lista (70/70, div#lista jeden na stronę),
  // tabela zleceń to ZAWSZE table#tab_zlecenia_lab (69/69; bywa ich kilka —
  // wizyta i podsumowanie pacjenta — bierzemy pierwszą w kolejności dokumentu,
  // jak dawniej). Reszta trafień reguły po nagłówku to kopie przyklejonych
  // nagłówków w body i tabele panelu wizyty (skierowania, dokumenty), gdzie klik
  // i tak był blokowany przez isEdycjaWizytyOpen. Nagłówek nadal sprawdzamy
  // (isWizytyListTable/isLabOrdersTable) — to samo id w innym oknie Serum.
  // Pomiar: dawny przelot po wszystkich tabelach to krok lab:findLabOrdersTable
  // w logach z 12 sesji 03–09.11: 0,22–0,45 ms na tick, 45,8 s z 278,9 s całego
  // ticka (16%, najdroższy krok skryptu). Benchmark (Firefox 159, 1:1 ta sama
  // klasyfikacja, 7,8–40 tys. el., 183–426 tabel, ~/serum-audyt/test-ipom/
  // bench-tabele.html): stary 50–104 µs, po wstawieniu tabeli do DOM 128–768 µs.
  // Tabela zleceń przez getElementById (≤0,2 µs; zwraca pierwszą w kolejności
  // dokumentu — tę samą co dawna pętla). 3.152–3.154 brały ją przez
  // querySelectorAll('#tab_zlecenia_lab'), a w trybie quirks Serum to pełny
  // przelot dokumentu (18–1280 µs, bench-quirks-listy.html). Pamięć w obrębie uiTick().
  let tabeleTickCache = null;
  function tabeleStrony() {
    if (tabeleTickCache) return tabeleTickCache;
    const wynik = { wizyty: [], lab: null };
    const lista = document.getElementById('lista');
    if (lista) {
      for (const t of lista.children) {
        if (t.tagName === 'TABLE' && isWizytyListTable(t)) wynik.wizyty.push(t);
      }
    }
    const lab = document.getElementById('tab_zlecenia_lab');
    if (lab && isLabOrdersTable(lab)) wynik.lab = lab;
    if (visCache) tabeleTickCache = wynik;
    return wynik;
  }

  // --- profil czasu modułów ---
  // Audyt wydajności bez pomiaru to zgadywanie, więc tick mierzy sam siebie:
  // ile milisekund zjada każdy moduł, ile razy był wołany i jaki był jego
  // najgorszy pojedynczy przebieg. Koszt: dwa performance.now() na moduł
  // (~mikrosekundy), czyli znacznie mniej niż cokolwiek, co mierzymy.
  const modProfile = new Map();
  // Profil KROKÓW wewnątrz najdroższych modułów. Pomiar na poziomie modułu
  // powiedział „syncTopPager 25 ms”, ale nie powiedział KTÓRA linijka — a
  // zgadywanie już raz mnie w tym miejscu wyprowadziło w pole.
  const krokProfile = new Map();

  function mierz(nazwa, fn) {
    const t0 = performance.now();
    try {
      return fn();
    } finally {
      const dt = performance.now() - t0;
      const p = krokProfile.get(nazwa);
      if (p) { p.ms += dt; p.n++; if (dt > p.max) p.max = dt; }
      else krokProfile.set(nazwa, { ms: dt, n: 1, max: dt });
    }
  }

  function formatKrokProfile() {
    if (!krokProfile.size) return '(brak pomiarów)';
    return [...krokProfile.entries()]
      .sort((a, b) => b[1].ms - a[1].ms)
      .map(([nazwa, p]) =>
        '  ' + p.ms.toFixed(0).padStart(7) + ' ms łącznie' +
        ' | ' + (p.ms / p.n).toFixed(2).padStart(6) + ' ms śr.' +
        ' | ' + p.max.toFixed(1).padStart(6) + ' ms max' +
        ' | ' + String(p.n).padStart(5) + '×' +
        ' | ' + nazwa)
      .join('\n');
  }
  let uiTickTotalMs = 0;
  let uiTickSlowestMs = 0;
  let uiTickSlowestAt = 0;
  let uiTickSlowestModule = '';
  let ostatniLogDlugiegoTicka = 0;

  function formatModuleProfile() {
    if (!modProfile.size) return '(brak pomiarów)';
    const wiersze = [...modProfile.entries()]
      .sort((a, b) => b[1].ms - a[1].ms)
      .map(([name, p]) =>
        '  ' + p.ms.toFixed(0).padStart(7) + ' ms łącznie' +
        ' | ' + (p.ms / p.n).toFixed(2).padStart(6) + ' ms śr.' +
        ' | ' + p.max.toFixed(1).padStart(6) + ' ms max' +
        ' | ' + name
      );
    const suma = uiTickTotalMs.toFixed(0);
    const sredniTick = uiTickCount ? (uiTickTotalMs / uiTickCount).toFixed(2) : '—';
    return (
      '  RAZEM w uiTick: ' + suma + ' ms (średnio ' + sredniTick + ' ms/tick, ' +
      'najgorszy ' + uiTickSlowestMs.toFixed(1) + ' ms' +
      (uiTickSlowestAt ? ' o ' + new Date(uiTickSlowestAt).toLocaleTimeString('pl-PL') : '') +
      (uiTickSlowestModule ? ', głównie ' + uiTickSlowestModule : '') + ')\n' +
      wiersze.join('\n')
    );
  }

  // --- okno RECEPTY/E-RECEPTY: nasze automaty mają tam milczeć ---
  // To okno leży NA panelu edycji wizyty w tym samym dokumencie, więc wszystkie
  // bramki oparte o tekst całej strony („uwagi z terminarza”, „czy zapisać
  // świadczenie”) nadal przechodzą i moduły panelu wizyty pracują pełną parą,
  // choć nie mają tam nic do roboty. Gorsze niż sam koszt: one PISZĄ do DOM
  // (klasy komórek, czyszczenie listy podpowiedzi, styl mini-paginacji) w
  // oknie, w którym w tym samym czasie pracuje dawkomat i reszta skryptów
  // recept. Dopóki to okno jest otwarte, pomijamy moduły należące do panelu
  // wizyty; zostają tylko te, które NAPRAWDĘ dotyczą recept (WYNIKI OPERACJI
  // po wysyłce, PIN e-recepty) oraz obsługa okien dialogowych.
  const MODULY_POMIJANE_W_RECEPTACH = new Set([
    'modLuxMed',
    'modIcd9Auto',
    'modWywiadFokusStart',
    'modProceduryDodatkowe',
    'modDashboardNav',
    'modHistoriaWizytFiltr',
    'markPatientCells',
    'modLabWierszEdytuj',
    'modIpomWierszEdytuj',
    'modIpomKarta',
    'modWizSzablony',
    'modIpomEtykieta',
    'modIpomPorada',
    'modSmsKody',
  ]);
  // modLabWklejWyniki i syncTopPager NIE są tu wymienione celowo: wstrzykują
  // własne elementy do strony, więc muszą się wykonać, żeby je SCHOWAĆ —
  // pominięcie zostawiłoby je wiszące nad oknem recept.


  // Pokazane okna „popup-window” (serum2: Recepty, WYNIKI OPERACJI, wydruki)
  // — żywa lista klas zamiast przelotu selektorem, wspólna dla ticka.
  let pokazanePopupyTickCache = null;
  function pokazanePopupy() {
    if (pokazanePopupyTickCache) return pokazanePopupyTickCache;
    const wynik = [];
    for (const p of document.getElementsByClassName('popup-window')) if (p.classList.contains('show')) wynik.push(p);
    if (visCache) pokazanePopupyTickCache = wynik; // pamięć tylko w obrębie uiTick()
    return wynik;
  }

  let oknoReceptTickCache = null;
  function oknoReceptOtwarte() {
    if (oknoReceptTickCache !== null) return oknoReceptTickCache;
    let znalezione = false;
    for (const popup of pokazanePopupy()) {
      const h1 = popup.querySelector('.popup-header h1');
      if (!h1 || !/recept/i.test(h1.textContent || '')) continue;
      if (!isOverlayElementVisible(popup)) continue;
      znalezione = true;
      break;
    }
    oknoReceptTickCache = znalezione;
    return znalezione;
  }

  let receptyCiszaOd = false;

  function uiTick() {
    uiTickCount++;
    uiLastTickAt = Date.now();
    tabeleTickCache = null;
    oknoReceptTickCache = null;
    pokazanePopupyTickCache = null;
    visCache = new WeakMap();
    const tTickStart = performance.now();
    let najgorszyMs = 0;
    let najgorszyModul = '';

    const cisza = oknoReceptOtwarte();
    if (cisza !== receptyCiszaOd) {
      receptyCiszaOd = cisza;
      dbg('uiTick: okno RECEPTY/E-RECEPTY ' + (cisza ? 'otwarte — wyciszam moduły panelu wizyty' : 'zamknięte — moduły panelu wizyty znów aktywne'));
      // Czas wyciszenia nie liczy się do limitu próby ICD-9.
      if (!cisza && icd9AutoPending) icd9AutoPendingSince = Date.now();
    }

    for (const [name, fn] of UI_TICK_STEPS) {
      if (cisza && MODULY_POMIJANE_W_RECEPTACH.has(name)) continue;
      const t0 = performance.now();
      try {
        fn();
      } catch (e) {
        // Rate-limit: to samo źródło błędu nie zaśmieca 300-wpisowego bufora
        // logu przy każdym kolejnym ticku (mogą ich być dziesiątki na sekundę).
        const sig = name + ':' + (e?.message || e);
        if (!uiTickErrLogged.has(sig)) {
          uiTickErrLogged.add(sig);
          dbg('uiTick: wyjątek w ' + name + ' — ' + (e?.message || e));
        }
      }
      const dt = performance.now() - t0;
      const p = modProfile.get(name);
      if (p) { p.ms += dt; p.n++; if (dt > p.max) p.max = dt; }
      else modProfile.set(name, { ms: dt, n: 1, max: dt });
      if (dt > najgorszyMs) { najgorszyMs = dt; najgorszyModul = name; }
    }

    visCache = null;

    const tickMs = performance.now() - tTickStart;
    uiTickTotalMs += tickMs;
    if (tickMs > uiTickSlowestMs) {
      uiTickSlowestMs = tickMs;
      uiTickSlowestAt = uiLastTickAt;
      uiTickSlowestModule = najgorszyModul + ' (' + najgorszyMs.toFixed(1) + ' ms)';
    }
    // Powyżej ~50 ms pojedynczy tick jest już odczuwalny jako zacięcie
    // interfejsu (klatka to 16 ms). Logujemy najwyżej raz na 5 s, żeby przy
    // serii takich ticków nie zapchać bufora samym narzekaniem na siebie.
    if (tickMs > 50 && uiLastTickAt - ostatniLogDlugiegoTicka > 5000) {
      ostatniLogDlugiegoTicka = uiLastTickAt;
      dbg('uiTick: DŁUGI TICK ' + tickMs.toFixed(0) + ' ms — najwięcej ' + najgorszyModul +
        ' (' + najgorszyMs.toFixed(0) + ' ms)');
    }
  }

  function scheduleUi() {
    if (uiTimer) return;
    uiTimer = setTimeout(() => {
      uiTimer = null;
      uiTick();
    }, 400);
  }

  function scheduleUiSoon() {
    // Przełączenie zakładki (np. HISTORIA WIZYT) często tylko zmienia widoczność
    // istniejących paneli, bez dodawania węzłów — obserwator childList wtedy
    // milczy i tick czekał na przypadkową mutację (stąd opóźnienie kliknięcia
    // „Filtruj”). Klik to zawsze początek takiej zmiany, więc po nim odpalamy
    // tick szybciej i bez czekania na obserwator.
    if (uiTimer) clearTimeout(uiTimer);
    uiTimer = setTimeout(() => {
      uiTimer = null;
      uiTick();
    }, 120);
  }

  // Tick o konkretnej porze — dla modułów, które czekają na UPŁYW CZASU, a nie
  // na zmianę w DOM (limit próby ICD-9, limit Historii wizyt w tle). Zastępuje
  // dawny interwał co 3 s, który był „siatką bezpieczeństwa” na wszelki
  // wypadek, a dawał 28–47% wszystkich ticków (logi 22.09 i 28.09). Trzymamy
  // tylko najbliższy termin — moduł, który dalej czeka, zgłasza się ponownie
  // przy każdym ticku.
  let tickZaTimer = null;
  let tickZaAt = 0;
  function zaplanujTickZa(ms) {
    const at = Date.now() + Math.max(0, ms);
    if (tickZaTimer && tickZaAt <= at) return;
    clearTimeout(tickZaTimer);
    tickZaAt = at;
    tickZaTimer = setTimeout(() => {
      tickZaTimer = null;
      uiTick();
    }, Math.max(0, ms));
  }

  // --- RECEPTY/E-RECEPTY: Esc zamyka popup recept zamiast całej wizyty ---

  function bootReceptyEsc() {
    // Serum na Esc zamyka całe okno „Edycja wizyty”. Gdy otwarty jest popup
    // recept (#serum2popupWindow z nagłówkiem „Recepty/e-Recepty”),
    // przechwytujemy PRAWDZIWE naciśnięcie Esc w fazie capture (przed
    // handlerami strony), zatrzymujemy je i klikamy krzyżyk popupu
    // (button.popup-close) — zamyka się tylko widok recept.
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return;
        const popup = document.getElementById('serum2popupWindow');
        if (!popup || !popup.classList.contains('show') || !isOverlayElementVisible(popup)) return;
        const title = popup.querySelector('.popup-header h1')?.textContent || '';
        if (!/recept/i.test(title)) return;
        const closeBtn = popup.querySelector('button.popup-close');
        if (!closeBtn) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        dbg('bootReceptyEsc: Esc → klik krzyżyka popupu Recepty/e-Recepty');
        closeBtn.click();
      },
      true
    );
  }

  // --- ZAŚWIADCZENIA: Esc pyta o potwierdzenie zamiast od razu zamykać ---

  function bootZaswiadczeniaEsc() {
    // Omyłkowy Esc w oknie „DODAWANIE ZAŚWIADCZENIA …” lub „EDYCJA
    // ZAŚWIADCZENIA …” (ZUS OL-9, o stanie zdrowia itd.) zamykał dokument
    // bez ostrzeżenia i tracił wpisaną/edytowaną treść. Przechwytujemy Esc
    // w fazie capture i pytamy natywnym confirm():
    // OK → przepuszczamy zdarzenie dalej (Serum zamyka okno jak dotychczas),
    // Anuluj → zatrzymujemy Esc i nic się nie zamyka. confirm() jest wołane
    // z piaskownicy Tampermonkey, więc nie przechodzi przez auto-OK z modułu
    // dialogów (tamten patch działa na confirm strony, nie nasz).
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return;
        // Okna starego Serum dostają tytuł w span.h3_tytul (uf_pokaz_div —
        // źródło strony; tak samo POWÓD EDYCJI, IPOM, WYSYŁKA SMS z inspektora).
        // Dawniej: tekst całego <body> przy każdym Esc, a gdy fraza była
        // w DOM — textContent KAŻDEGO elementu (html, body… po ~10 mln znaków).
        let heading = null;
        for (const el of document.getElementsByClassName('h3_tytul')) {
          if (/^(dodawanie|edycja) zaświadczenia/.test(normalize(el.textContent)) && isOverlayElementVisible(el)) {
            heading = el;
            break;
          }
        }
        if (!heading) return;
        if (window.confirm('Czy na pewno zamknąć dokument bez zapisu?')) {
          dbg('bootZaswiadczeniaEsc: potwierdzono zamknięcie zaświadczenia przez Esc');
          return;
        }
        dbg('bootZaswiadczeniaEsc: anulowano zamknięcie — Esc zatrzymany');
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true
    );
  }

  // --- IPOM: Esc pyta o potwierdzenie zamiast od razu zamykać ---

  function ipomPopupNaWierzchu() {
    // Okna otwierane z karty IPOM (ICD9 → div#ListIcd9Popup, Słownik →
    // div#listDictionaryIcd9Popup, ICD10, Z historii wizyt, PIN…) to popupy
    // serum2: ser.openPopupAjax dokleja div.popup-window na koniec .serum2body
    // i pokazuje go klasą `show` (z-index 211, karta IPOM w _uf_przegladarka2:
    // 210 — ipom-esc-diag 19.11). Kolejność w DOM = kolejność otwierania, więc
    // ostatni widoczny jest na wierzchu. Żywa lista klas — bez przelotu po DOM.
    const popupy = document.getElementsByClassName('popup-window');
    for (let i = popupy.length - 1; i >= 0; i--) {
      const p = popupy[i];
      if (p.classList.contains('show') && isOverlayElementVisible(p)) return p;
    }
    return null;
  }

  function bootIpomEsc() {
    // Omyłkowy Esc w widoku IPOM (nagłówek <span id="ipom" class="h3_tytul">IPOM</span>,
    // zamykany przez div.div_close → uf_schowaj_div()) zamykał go bez zapisu.
    // Ten sam mechanizm co przy zaświadczeniach: capture + natywny confirm().
    //
    // Esc w Serum robi DWIE rzeczy naraz (ipom-esc-diag 19.11):
    //   document.onkeydown = in_obsl_klawisz → uf_schowaj_div() zamyka
    //     najwyższe okno uf_pokaz_div — czyli całą kartę IPOM;
    //   jQ(window).keydown → klik .popup-close popupu ser.popupsList.last()
    //     i ser.popupsList.pop().
    // Esc w oknie ICD9/Słownik nad kartą zamykał więc i okno, i kartę (a my
    // pytaliśmy o zamknięcie IPOM). Gdy nad kartą jest popup, zatrzymujemy Esc
    // i robimy tylko to drugie: krzyżyk popupu (jego handler Serum usuwa okno,
    // ale listy nie rusza) + zdjęcie go z ser.popupsList, jak robi Serum.
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return;
        // Tytuły okien uf_pokaz_div: span.h3_tytul (0–2 na stronie) — żywa lista
        // klas zamiast querySelector('#ipom'), który w trybie quirks przelatuje DOM.
        let naglowek = null;
        for (const el of document.getElementsByClassName('h3_tytul')) {
          if (el.id === 'ipom') {
            naglowek = el;
            break;
          }
        }
        if (!naglowek || !isOverlayElementVisible(naglowek)) return;
        const popup = ipomPopupNaWierzchu();
        if (popup) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const krzyzyk = popup.querySelector('.popup-close');
          if (!krzyzyk) {
            dbg('bootIpomEsc: popup #' + popup.id + ' nad kartą bez .popup-close — Esc zatrzymany, karta zostaje');
            return;
          }
          krzyzyk.click();
          try {
            const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
            const lista = uw.ser?.popupsList;
            if (lista && lista.length && lista[lista.length - 1] === popup.id) lista.pop();
          } catch (err) {
            dbg('bootIpomEsc: ser.popupsList — ' + (err?.message || err));
          }
          dbg('bootIpomEsc: Esc → zamknięty tylko popup #' + popup.id + ' (karta IPOM zostaje)');
          return;
        }
        if (window.confirm('Czy na pewno zamknąć IPOM bez zapisu?')) {
          dbg('bootIpomEsc: potwierdzono zamknięcie IPOM przez Esc');
          return;
        }
        dbg('bootIpomEsc: anulowano zamknięcie — Esc zatrzymany');
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true
    );
  }

  // --- PODGLĄD WYDRUKU (zalecenia, skierowania, ...): auto-zamknięcie po
  // wydruku + Esc. Wszystkie te panele („PODGLĄD WYDRUKU ZALECENIA”,
  // „PODGLĄD WYDRUKU SKIEROWANIE DO LABORATORIUM” itd.) mają ten sam
  // mechanizm zamykania i identyczny prefiks id (id^="podgladWydruku") —
  // stąd jedna, wspólna obsługa zamiast osobnego modułu na każdy typ
  // dokumentu.

  function findPodgladWydrukuHeading() {
    // Nie getElementById — po kilku otwarciach Serum zostawia w DOM stare,
    // niewidoczne kopie popupu z tym samym id (jak przy „PODGLĄD WYNIKÓW”),
    // a getElementById zwróciłby pierwszą (potencjalnie martwą) kopię.
    // Nagłówek to tytuł okna uf_pokaz_div: <span class="h3_tytul"
    // id="podgladWydruku…"> (zrzuty serum-diag 27.10–10.11: 3 warianty, zawsze
    // span.h3_tytul w div.przegladarka; .h3_tytul na stronie 0–2). Żywa lista
    // klas przelicza się tylko, gdy do DOM wchodzi/wychodzi element tej klasy
    // (otwarcie/zamknięcie okna). Dawne [id^="podgladWydruku"] szło po całym
    // dokumencie przy każdym wywołaniu, a koszt rośnie z liczbą elementów z id
    // (logi 03–09.11: modPodgladWydrukuFokus 0,31 ms/tick; benchmark z gęstymi
    // id bench-selektory-id.html 105–762 µs → ≤1 µs).
    for (const el of document.getElementsByClassName('h3_tytul')) {
      if (el.id.startsWith('podgladWydruku') && isOverlayElementVisible(el)) return el;
    }

    // Drugi wariant tego samego rodzaju okna: generyczny popup Serum
    // (.popup-window.show, ten sam komponent co np. Recepty/e-Recepty) z
    // nagłówkiem zaczynającym się od „WYDRUK …” — np. „WYDRUK POTWIERDZENIA
    // WYSŁANIA SKIEROWANIA ELEKTRONICZNEGO” (div#ereferralFrame). Zwracamy
    // cały popup (nie sam nagłówek) — closePodgladWydruku rozpozna go po
    // klasie i zamknie właściwym dla niego przyciskiem.
    for (const popup of pokazanePopupy()) {
      if (!isOverlayElementVisible(popup)) continue;
      const h1 = popup.querySelector('.popup-header h1');
      if (h1 && /^wydruk\b/i.test(normLabel(h1.textContent))) return popup;
    }
    return null;
  }

  function closePodgladWydruku() {
    const heading = findPodgladWydrukuHeading();
    if (!heading) return false;

    // Wariant „.popup-window” (np. ereferralFrame) ma własny krzyżyk
    // (button.popup-close), tak jak popup Recepty/e-Recepty.
    if (heading.classList?.contains('popup-window')) {
      const closeBtn = heading.querySelector('button.popup-close');
      closeBtn?.click();
      const closed = !findPodgladWydrukuHeading();
      dbg('closePodgladWydruku: klik popup-close, zamknięto=' + closed);
      return closed;
    }

    // Ten sam mechanizm co przy „PODGLĄD WYNIKÓW”: uf_schowaj_div() wprost
    // (z pominięciem warunku uf_czy_schowac), fallback — klik w div.div_close
    // obok nagłówka.
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (typeof uw.uf_schowaj_div === 'function') {
      try {
        uw.uf_schowaj_div();
      } catch (e) {
        dbg('closePodgladWydruku: błąd uf_schowaj_div(): ' + e);
      }
      if (!findPodgladWydrukuHeading()) {
        dbg('closePodgladWydruku: zamknięto przez uf_schowaj_div()');
        return true;
      }
    }
    const closeBtn = heading.closest('h3')?.querySelector('.div_close') ||
      document.querySelector('div.div_close[onclick*="uf_schowaj_div"]');
    closeBtn?.click();
    const closed = !findPodgladWydrukuHeading();
    dbg('closePodgladWydruku: klik div_close, zamknięto=' + closed);
    return closed;
  }

  // Wbudowana przeglądarka PDF Firefoksa przy ramce węższej niż 750 px chowa
  // „Drukuj”/„Zapisz” do menu » na końcu paska. Od Firefoksa 157 pasek ma dwa
  // nowe przyciski (komentarz, podpis), nie mieści się w 700 px ramce
  // iframe#wydruka.printFrame i menu » ląduje za krawędzią. Samo okno
  // i tak zajmuje całą szerokość strony — wystarczy poszerzyć ramkę.
  // Tę samą ramkę (id wydruka, klasa printFrame) wstawia prescriptions.js we
  // wszystkich podglądach recept: #printElectronicPrescriptionPackage
  // (potwierdzenie pakietu), #printPrescription, #prescriptionVer-<pakiet>
  // — oprócz skierowań (#ereferralFrame), dlatego bez zawężania do kontenera;
  // max-width chroni węższe miejsca. Czysty CSS: zero pracy w ticku.
  const podgladPdfStyle = document.createElement('style');
  podgladPdfStyle.textContent = 'iframe#wydruka.printFrame { width: 920px !important; max-width: 100% !important; }';
  document.documentElement.appendChild(podgladPdfStyle);

  // --- Diagnostyka podglądu wydruku (3.130) ---
  // 03.11 zgłoszone: czasem podgląd „Zalecenia” / „Skierowanie do laboratorium”
  // w Firefoksie (iframe#wydruka → /pdf/wydruk_xml_fo/*.pdf, wbudowana
  // przeglądarka PDF) jest cały czarny, bez treści. Zdarza się rzadko, więc
  // bez zgadywania: każdy podgląd zostawia jedną linię (wczytanie ramki,
  // Resource Timing PDF-a, rozmiar ramki, zabrany fokus, przerwy wątku,
  // sposób zamknięcia), a z menu „Podgląd wydruku czarny — zapisz stan” idzie
  // pełny zrzut tej chwili. Wnętrze ramki PDF jest dla strony niedostępne
  // (zrzuty serum-diag: dostęp=nie), więc zrzut opisuje wszystko wokół niej:
  // co leży na jej środku, style przodków, duplikaty #wydruka, przesłony,
  // kopię PDF-a z pamięci podręcznej (only-if-cached, bez sieci).
  // Zapis w localStorage strony (czytaj-diag.py --podglad), niezależnie od
  // bufora logu i od serum-diag. Koszt tylko przy otwartym podglądzie.
  const PODGLAD_DIAG_KLUCZ = 'serum_ui_podglad_v1';
  let podgladDiag = null;

  function opisEl(el) {
    if (!el || el.nodeType !== 1) return String(el);
    let s = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '');
    for (let i = 0; i < el.classList.length && i < 3; i++) s += '.' + el.classList[i];
    return s;
  }
  function rectTxt(el) {
    if (!el?.isConnected) return 'poza dokumentem';
    const r = el.getBoundingClientRect();
    return Math.round(r.width) + '×' + Math.round(r.height) + ' @' + Math.round(r.left) + ',' + Math.round(r.top);
  }
  function srcTxt(src) {
    return String(src || '').replace(/^https:\/\/[^/]+/, '').slice(0, 120) || '(pusty)';
  }
  function rtTxt(e) {
    let s = e.initiatorType + ' ' + srcTxt(e.name) + ': ' + Math.round(e.duration) + ' ms';
    if (e.responseStart > 0 && e.requestStart > 0) s += ' (serwer ' + Math.round(e.responseStart - e.requestStart) + ' ms)';
    s += ', ' + e.encodedBodySize + ' B';
    if (e.decodedBodySize && e.decodedBodySize !== e.encodedBodySize) s += ' (rozp. ' + e.decodedBodySize + ' B)';
    if (e.transferSize === 0 && e.encodedBodySize > 0) s += ', z pamięci podręcznej';
    if (e.responseStatus) s += ', HTTP ' + e.responseStatus;
    // Dla ramki z PDF-em Firefox podaje tu text/html (dokument przeglądarki
    // PDF, sprawdzone w teście), więc to nie jest typ odpowiedzi serwera.
    if (e.contentType) s += ', typ RT ' + e.contentType;
    return s;
  }
  // Czy nawigacja ramki się zatwierdziła (test headless 05.11, ciemny motyw,
  // ~/serum-audyt/test-czarny). Dopóki nie przyjdą pierwsze bajty PDF-a
  // (brak odpowiedzi albo same nagłówki), w ramce siedzi początkowy
  // about:blank tego samego pochodzenia — dostępny dla strony, na ekranie
  // BIAŁY. Po pierwszych bajtach wchodzi przeglądarka PDF i contentDocument
  // jest null. Jeśli PDF urwie się w trakcie, ramka jest CZARNA (ciemne tło,
  // „0 z 0”, pasek postępu) i bez load — to jest zgłaszany czarny podgląd.
  function stanRamki(ramka) {
    try {
      const doc = ramka?.contentDocument;
      if (!doc) return 'przeglądarka PDF (dokument niedostępny)';
      return 'dokument ' + srcTxt(doc.URL) + ' ' + doc.readyState;
    } catch (e) { return 'wyjątek ' + (e?.name || e); }
  }
  function podgladRamka(heading) {
    const kont = heading?.closest?.('.przegladarka, .popup-window') || heading;
    return kont?.querySelector?.('iframe') || null;
  }
  function podgladDiagZapisz(rodzaj, txt) {
    try {
      let d = JSON.parse(localStorage.getItem(PODGLAD_DIAG_KLUCZ) || 'null');
      if (!d || typeof d !== 'object') d = {};
      const lista = Array.isArray(d[rodzaj]) ? d[rodzaj] : [];
      lista.push({ at: Date.now(), txt: txt });
      while (lista.length > (rodzaj === 'zrzuty' ? 8 : 60)) lista.shift();
      d[rodzaj] = lista;
      localStorage.setItem(PODGLAD_DIAG_KLUCZ, JSON.stringify(d));
    } catch (_) {}
  }
  function podgladZamkniecie(powod) {
    if (podgladDiag) podgladDiag.zamkniecie = powod;
  }
  function podgladDiagOpis(d) {
    return 'ramka na starcie ' + d.rectStart + '; load: ' + (d.loady.join(' | ') || 'brak w trakcie podglądu') +
      (d.ponowiono ? '; PONOWIONO ' + d.ponowiono : '') +
      '; PDF: ' + (d.rt.join(' | ') || 'brak wpisu Resource Timing') +
      '; inne zapytania zakończone w trakcie: ' + d.inne + ' (' + Math.round(d.inneB / 1024) + ' kB)' +
      (d.tlo.length ? ', ' + d.tlo.join(', ') : '') +
      '; fokus zabrany ' + d.blur + '×, max przerwa wątku ' + d.maxPrzerwa + ' ms';
  }
  // Zapytania serum-ui w tle (historia wizyt) z czasem względem otwarcia.
  function podgladTlo(co) {
    try {
      if (podgladDiag && podgladDiag.tlo.length < 4) {
        podgladDiag.tlo.push(co + ' +' + ((performance.now() - podgladDiag.t0) / 1000).toFixed(1) + ' s');
      }
    } catch (_) {}
  }

  // Strażnik wczytania (3.132). 05.11 13:09 czarny podgląd „Skierowanie do
  // laboratorium”: przez 20 s ramka nie dostała load ani wpisu Resource Timing,
  // choć inne zapytania do Serum w tym czasie przechodziły (historia wizyt
  // w tle, 926 kB). Czarny kolor = PDF urwany w trakcie (zob. stanRamki). W 59 udanych podglądach z 04–05.11 load przychodził po
  // 31–1846 ms, a ponowne otwarcie zadziałało od razu. Dlatego po 6 s bez load
  // ramka jeden raz wczytuje ten sam adres. Tylko przy fokusie strony, bo bez
  // niego może być otwarte okno drukowania albo menu. Woła go interwał
  // podglądu, który już działa — bez nowych timerów.
  const PODGLAD_PONOW_MS = 6000;
  function podgladStraznikWczytania() {
    const d = podgladDiag;
    if (!d || d.ponowiono || d.loady.length || !d.ramka?.isConnected) return;
    const ms = performance.now() - d.t0;
    if (ms < PODGLAD_PONOW_MS || document.hidden || !document.hasFocus()) return;
    const src = d.ramka.src;
    if (!/^https?:.*\/pdf\//.test(src)) return;
    d.ponowiono = 'po ' + (ms / 1000).toFixed(1) + ' s (stan ramki: ' + stanRamki(d.ramka) +
      ', inne zapytania do tej chwili: ' + d.inne + ')';
    dbg('podglądWydruku: brak load — ' + d.ponowiono + ' — wczytuję ramkę ponownie');
    showToast('PDF nie przyszedł w ' + Math.round(ms / 1000) + ' s — wczytuję podgląd ponownie', { durationMs: 4000 });
    d.ramka.src = src;
  }

  function podgladDiagStart(heading) {
    const ramka = podgladRamka(heading);
    const d = {
      t0: performance.now(), okno: opisEl(heading), ramka: ramka, src: ramka ? srcTxt(ramka.src) : 'brak ramki',
      rectStart: rectTxt(ramka), loady: [], rt: [], blur: 0, maxPrzerwa: 0, zamkniecie: '', po: null, onLoad: null,
      ponowiono: '', inne: 0, inneB: 0, tlo: [],
    };
    podgladDiag = d;
    if (!ramka) return;
    d.onLoad = () => {
      if (d.loady.length < 5) {
        d.loady.push(Math.round(performance.now() - d.t0) + ' ms, ' + srcTxt(ramka.src) + ', ' + rectTxt(ramka) +
          (isOverlayElementVisible(ramka) ? '' : ', NIEWIDOCZNA'));
      }
    };
    ramka.addEventListener('load', d.onLoad);
    try {
      // Wpis sprzed otwarcia (szybki PDF albo poprzedni podgląd z tym samym
      // adresem — stąd wiek). Bufor Resource Timing ma 250 miejsc i po
      // zapełnieniu nie przyjmuje nowych, obserwator dostaje je mimo to.
      const stare = performance.getEntriesByName(ramka.src);
      const e = stare[stare.length - 1];
      if (e) d.rt.push('sprzed ' + ((d.t0 - e.responseEnd) / 1000).toFixed(1) + ' s: ' + rtTxt(e));
      d.po = new PerformanceObserver((lista) => {
        for (const w of lista.getEntries()) {
          if (w.name === ramka.src || w.initiatorType === 'iframe' || /\/pdf\//.test(w.name)) {
            if (d.rt.length < 6) d.rt.push(rtTxt(w));
          } else {
            // Czy sieć i serwer żyją, gdy PDF nie przychodzi.
            d.inne++;
            d.inneB += w.encodedBodySize || 0;
          }
        }
      });
      d.po.observe({ type: 'resource' });
    } catch (_) {}
  }

  function podgladDiagKoniec() {
    const d = podgladDiag;
    if (!d) return;
    podgladDiag = null;
    try { d.po?.disconnect(); } catch (_) {}
    if (d.ramka && d.onLoad) d.ramka.removeEventListener('load', d.onLoad);
    const txt = d.okno + ' ' + d.src + ': otwarty ' + ((performance.now() - d.t0) / 1000).toFixed(1) + ' s, ' +
      podgladDiagOpis(d) + '; zamknięcie: ' + (d.zamkniecie || 'Serum/użytkownik');
    dbg('podglądWydruku: ' + txt);
    podgladDiagZapisz('podglady', txt);
  }

  function podgladZrzut() {
    const heading = findPodgladWydrukuHeading();
    const d = podgladDiag;
    const ramka = heading ? podgladRamka(heading) : null;
    const L = [];
    L.push('podgląd: ' + (heading ? opisEl(heading) : 'NIE WYKRYTY') + (d ? ', otwarty ' + ((performance.now() - d.t0) / 1000).toFixed(1) + ' s temu; ' + podgladDiagOpis(d) : ''));
    L.push('okno: ' + innerWidth + '×' + innerHeight + ', dpr ' + devicePixelRatio + ', ' + document.visibilityState +
      ', fokus ' + document.hasFocus() + ', aktywny ' + opisEl(document.activeElement) +
      ', ciemny motyw ' + matchMedia('(prefers-color-scheme: dark)').matches);
    for (const f of document.querySelectorAll('iframe[id="wydruka"]')) {
      L.push('iframe#wydruka' + (f === ramka ? ' (TA)' : '') + ': ' + srcTxt(f.src) + ', ' + rectTxt(f) +
        (isOverlayElementVisible(f) ? '' : ', niewidoczna') + ', w ' + opisEl(f.closest('.przegladarka, .popup-window')));
    }
    if (ramka) {
      L.push('stan ramki: ' + stanRamki(ramka) + (d && d.ramka !== ramka
        ? '; ramka z otwarcia: ' + (d.ramka?.isConnected ? 'INNA, nadal w dokumencie' : 'USUNIĘTA (Serum podmieniło ramkę)') : ''));
      const cs = getComputedStyle(ramka);
      const atr = [];
      for (const a of ramka.attributes) atr.push(a.name + '=' + srcTxt(a.value).slice(0, 60));
      L.push('ramka: display ' + cs.display + ', visibility ' + cs.visibility + ', opacity ' + cs.opacity +
        ', tło ' + cs.backgroundColor + ', color-scheme ' + cs.colorScheme + '; atrybuty: ' + atr.join(' '));
      const r = ramka.getBoundingClientRect();
      const stos = [];
      for (const el of document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)) {
        if (stos.length >= 6) break;
        const s = getComputedStyle(el);
        stos.push(opisEl(el) + ' [z ' + s.zIndex + ', op ' + s.opacity + ', tło ' + s.backgroundColor + ']');
      }
      L.push('na środku ramki (od wierzchu): ' + (stos.join(' > ') || 'nic (poza oknem?)'));
      const przodkowie = [];
      for (let el = ramka.parentElement; el && el !== document.documentElement; el = el.parentElement) {
        const s = getComputedStyle(el);
        const inne = [];
        if (s.display === 'none') inne.push('display none');
        if (s.visibility !== 'visible') inne.push('visibility ' + s.visibility);
        if (s.opacity !== '1') inne.push('opacity ' + s.opacity);
        if (s.transform !== 'none') inne.push('transform');
        if (s.filter !== 'none') inne.push('filter ' + s.filter);
        if (s.zIndex !== 'auto') inne.push('z ' + s.zIndex);
        if (s.position !== 'static') inne.push(s.position);
        if (s.overflow !== 'visible') inne.push('overflow ' + s.overflow);
        if (s.backgroundColor !== 'rgba(0, 0, 0, 0)') inne.push('tło ' + s.backgroundColor);
        przodkowie.push(opisEl(el) + (inne.length ? ' {' + inne.join(', ') + '}' : ''));
      }
      L.push('przodkowie ramki: ' + przodkowie.join(' < '));
    }
    for (const p of document.querySelectorAll('[id^="_uf_przeslona"]')) {
      L.push('przesłona ' + opisEl(p) + ': ' + (isOverlayElementVisible(p) ? 'WIDOCZNA ' + rectTxt(p) + ', z ' + getComputedStyle(p).zIndex : 'ukryta'));
    }
    const tekst = L.join('\n');
    const zapisz = (dopisek) => {
      const t = tekst + '\nPDF w pamięci podręcznej: ' + dopisek;
      dbg('podglądWydruku ZRZUT:\n' + t);
      podgladDiagZapisz('zrzuty', t);
    };
    // Kopia PDF-a z pamięci podręcznej — bez zapytania do serwera. W teście
    // headless odpowiedź przychodziła po 8 ms–3,5 s, stąd limit 10 s.
    const src = ramka?.src || '';
    if (!/^(https?|blob):/.test(src)) { zapisz('nie dotyczy (' + srcTxt(src) + ')'); return; }
    let gotowe = false;
    const limit = setTimeout(() => { if (!gotowe) { gotowe = true; zapisz('bez odpowiedzi w 10 s'); } }, 10000);
    fetch(src, src.startsWith('blob:') ? {} : { cache: 'only-if-cached', mode: 'same-origin' })
      .then((r) => r.arrayBuffer().then((b) => {
        const u = new Uint8Array(b);
        const pocz = String.fromCharCode.apply(null, u.subarray(0, 8));
        const kon = String.fromCharCode.apply(null, u.subarray(Math.max(0, u.length - 1024)));
        return 'HTTP ' + r.status + ', ' + (r.headers.get('content-type') || '?') + ', ' + u.length + ' B, początek ' +
          JSON.stringify(pocz) + ', %%EOF ' + (kon.includes('%%EOF') ? 'jest' : 'BRAK');
      }))
      .catch((e) => 'brak (' + (e?.message || e) + ')')
      .then((s) => { if (!gotowe) { gotowe = true; clearTimeout(limit); zapisz(s); } });
  }

  GM_registerMenuCommand?.('Podgląd wydruku czarny — zapisz stan (Serum)', () => {
    podgladZrzut();
    showToast('Zapisano stan podglądu wydruku (diagnostyka)');
  });

  let podgladWydrukuWatchTimer = null;
  let podgladWydrukuWatchLastBeat = 0;
  let podgladWydrukuFocusLost = false;

  function modPodgladWydrukuFokus() {
    // Zdarzenia wewnątrz ramki PDF (klik, klawisze) nie docierają do strony,
    // a po zamknięciu okna drukowania DOM się nie zmienia — obserwator mutacji
    // nie ma się od czego odpalić. Dlatego dopóki podgląd jest otwarty, działa
    // dedykowany interwał (startuje/gaśnie razem z podglądem — zero kosztu poza nim):
    // 1) ściąga fokus z ramki PDF, żeby Esc zawsze docierał do strony,
    // 2) wykrywa zamknięcie modalnego okna drukowania po „dziurze” czasowej
    //    (okno drukowania zamraża JS strony) i wtedy zamyka podgląd samo.
    const heading = findPodgladWydrukuHeading();
    if (!heading) {
      if (podgladWydrukuWatchTimer) {
        clearInterval(podgladWydrukuWatchTimer);
        podgladWydrukuWatchTimer = null;
      }
      podgladDiagKoniec();
      return;
    }
    if (podgladWydrukuWatchTimer) return;

    podgladDiagStart(heading);
    podgladWydrukuWatchLastBeat = Date.now();
    podgladWydrukuFocusLost = false;
    podgladWydrukuWatchTimer = setInterval(() => {
      if (!findPodgladWydrukuHeading()) {
        clearInterval(podgladWydrukuWatchTimer);
        podgladWydrukuWatchTimer = null;
        podgladDiagKoniec();
        return;
      }
      const now = Date.now();
      const gap = now - podgladWydrukuWatchLastBeat;
      podgladWydrukuWatchLastBeat = now;
      if (podgladDiag && !document.hidden && gap - 250 > podgladDiag.maxPrzerwa) podgladDiag.maxPrzerwa = gap - 250;
      podgladStraznikWczytania();
      if (gap > 2000 && !document.hidden) {
        dbg('modPodgladWydrukuFokus: JS był zamrożony ' + gap + 'ms (okno drukowania) — zamykam podgląd');
        podgladZamkniecie('JS zamrożony ' + gap + ' ms');
        closePodgladWydruku();
        return;
      }

      // Okno „Drukuj” to dialog samego Firefoksa (nie DOM strony — dlatego
      // inspektor go nie widzi, afterprint milczy, a JS się nie zamraża).
      // Gdy jest otwarte, strona traci fokus OKNA; odzyskanie fokusu przy
      // wciąż widocznej karcie = dialog właśnie zamknięty → zamykamy podgląd.
      if (document.hidden) {
        podgladWydrukuFocusLost = false; // przełączenie karty to nie okno drukowania
      } else if (!document.hasFocus()) {
        podgladWydrukuFocusLost = true;
      } else if (podgladWydrukuFocusLost) {
        podgladWydrukuFocusLost = false;
        dbg('modPodgladWydrukuFokus: strona odzyskała fokus po dialogu drukowania — zamykam podgląd');
        podgladZamkniecie('fokus po dialogu drukowania');
        closePodgladWydruku();
        return;
      }

      const ae = document.activeElement;
      if (ae && ae.tagName === 'IFRAME') {
        ae.blur();
        if (podgladDiag) podgladDiag.blur++;
      }
    }, 250);
  }

  function bootPodgladWydruku() {
    // Po wydruku (zaleceń, skierowań, ...) podgląd zostaje otwarty i trzeba
    // było klikać krzyżyk. afterprint odpala się po zamknięciu okna
    // drukowania — wtedy zamykamy podgląd automatycznie (małe opóźnienie,
    // żeby druk zdążył się wysłać).
    window.addEventListener('afterprint', () => {
      if (!findPodgladWydrukuHeading()) return;
      podgladZamkniecie('afterprint');
      setTimeout(() => closePodgladWydruku(), 300);
    });

    // Powrót na kartę po przełączeniu (przeglądarka dławi interwały w tle)
    // nie może wyglądać jak „dziura po oknie drukowania” — resetujemy zegar.
    document.addEventListener('visibilitychange', () => {
      podgladWydrukuWatchLastBeat = Date.now();
    });

    // Esc w tym widoku nic nie robił — podpinamy zamknięcie podglądu.
    // Fallback na wypadek, gdy druk idzie z wbudowanej przeglądarki PDF
    // (osobna ramka) i afterprint nie dociera do strony.
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return;
        if (!findPodgladWydrukuHeading()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        dbg('bootPodgladWydruku: Esc → zamykam PODGLĄD WYDRUKU');
        podgladZamkniecie('Esc');
        closePodgladWydruku();
      },
      true
    );
  }

  function start() {
    bootLogin();
    bootReceptyEsc();
    bootZaswiadczeniaEsc();
    bootIpomEsc();
    bootPodgladWydruku();

    // Okno WYNIKI OPERACJI (div#ereferralFrame.popup-window) bywa gotowym,
    // wcześniej istniejącym w DOM węzłem — Serum je pokazuje samym dodaniem
    // klasy „show”, BEZ żadnej zmiany childList. Bez obserwacji atrybutów
    // ten obserwator w ogóle nie reagował na takie pojawienie się okna, więc
    // uiTick()/modWynikiOperacji() nie uruchamiały się wcale (stąd całkowity
    // brak wpisu w logu dla takich wystąpień) — okno bywało zamykane tylko
    // przypadkiem, gdy jakiś PÓŹNIEJSZY klik gdziekolwiek na stronie
    // (np. w innym panelu) odpalał scheduleUiSoon() przez osobny listener kliknięć.
    // Mutacje pochodzące z WŁASNYCH elementów skryptu (toast, górna
    // paginacja, przycisk kopiowania wyników) są ignorowane — patrz
    // isOwnUiNode(): bez tego filtra pozycjonowanie tych elementów na każdym
    // ticku samo wywoływało kolejny tick i pętla nigdy nie wygasała.
    const observer = new MutationObserver((records) => {
      for (const rec of records) {
        if (isNoiseMutation(rec)) { szumOdfiltrowany++; continue; }
        if (rec.type === 'childList') {
          let onlyOwn = true;
          for (const n of rec.addedNodes) if (!isOwnUiNode(n)) { onlyOwn = false; break; }
          if (onlyOwn) for (const n of rec.removedNodes) if (!isOwnUiNode(n)) { onlyOwn = false; break; }
          if (onlyOwn && (rec.addedNodes.length || rec.removedNodes.length)) continue;
          if (onlyOwn && isOwnUiNode(rec.target)) continue;
        } else if (isOwnUiNode(rec.target)) {
          continue;
        }
        noteTickTrigger(rec);
        scheduleUi();
        return;
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      // value/checked — strona ustawia też atrybut (nie tylko właściwość):
      // w logu 28.09 m.in. input#hid_idkontaktu[value] przy zmianie wizyty.
      // disabled — przycisk („Podpisz” itp.) odblokowany przez stronę bez innej
      // zmiany w DOM; dawniej łapał to dopiero interwał co 3 s.
      attributeFilter: ['class', 'style', 'value', 'checked', 'disabled'],
    });
    document.addEventListener('input', scheduleUi, true);
    document.addEventListener('click', scheduleUiSoon, true);
    window.addEventListener('resize', scheduleUi);
    // Mini-paginacja i przycisk „Wklej ostatnie wyniki” są pozycjonowane
    // względem elementów strony — przewinięcie kontenera przesuwa je bez
    // żadnej mutacji. Tylko gdy któryś z nich jest na stronie.
    document.addEventListener('scroll', () => {
      if (topPagerEl || labWklejBtnEl) scheduleUi();
    }, { capture: true, passive: true });
    // Po zamknięciu systemowego okna drukowania strona odzyskuje fokus,
    // a w DOM nic się nie zmienia — bez tego ticka modPodgladWydrukuFokus nie
    // miałby kiedy ściągnąć fokusu z ramki PDF.
    window.addEventListener('focus', scheduleUiSoon);

    uiTick();
    setTimeout(uiTick, 800);
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
