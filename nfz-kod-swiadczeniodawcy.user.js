// ==UserScript==
// @name         NFZ — kod świadczeniodawcy przy logowaniu
// @namespace    local.nfz-kod-swiadczeniodawcy
// @version      1.4.0
// @updateURL    https://raw.githubusercontent.com/MikolajQ/userscripty/main/nfz-kod-swiadczeniodawcy.user.js
// @downloadURL  https://raw.githubusercontent.com/MikolajQ/userscripty/main/nfz-kod-swiadczeniodawcy.user.js
// @description  Logowanie NFZ (dt.nfz.gov.pl): sam wybiera zapamiętany oddział i typ kontrahenta (zapamiętuje ręczny wybór) i wpisuje kod świadczeniodawcy oraz login (zapamiętany przy logowaniu); hasło podaje Firefox. Kod ustawia się z menu menedżera skryptów (Violentmonkey).
// @match        https://dt.nfz.gov.pl/ap-idp-mfa/user/auth/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const LOG = (...a) => console.log('[nfz-logowanie]', ...a);

  // Repo jest publiczne — kod i wybory nie są w skrypcie, tylko w pamięci menedżera skryptów.
  const KLUCZ = 'nfz_kod_swiadczeniodawcy';
  // id/name pól ("FFFRAX…") wyglądają na generowane, więc szukamy po układzie formularza.
  const FORM = 'form.auth-login-form';
  const SELEKTOR = FORM + ' .auth-swiad input.login';
  const KLUCZ_LOGIN = 'nfz_login';
  const LOGIN = FORM + ' input[name="FFFRAXlogin"]';
  const HASLO = FORM + ' input[type="password"]';
  // Listy: oddział wojewódzki, potem typ kontrahenta (druga ukryta do wyboru pierwszej).
  // Wartości opcji są zaszyfrowane (np. "Nj3ypMijiB4-"), więc wybieramy po tekście.
  const LISTY = [
    { klucz: 'nfz_wybor_oddzial', sel: () => document.querySelectorAll(FORM + ' select.login')[0] },
    { klucz: 'nfz_wybor_typ',     sel: () => document.querySelectorAll(FORM + ' select.login')[1] },
  ];

  GM_registerMenuCommand('Ustaw kod świadczeniodawcy', () => {
    const pole = document.querySelector(SELEKTOR);
    // Podpowiedź: to, co jest w polu (np. wybrane z listy strony), inaczej zapamiętany kod.
    const kod = prompt('Kod świadczeniodawcy (puste = nie wpisuj):',
      (pole && pole.value.trim()) || GM_getValue(KLUCZ, ''));
    if (kod === null) return;
    GM_setValue(KLUCZ, kod.trim());
    if (pole && kod.trim()) pole.value = kod.trim();
  });

  GM_registerMenuCommand('Ustaw login', () => {
    const l = prompt('Login (puste = nie wpisuj):', GM_getValue(KLUCZ_LOGIN, ''));
    if (l !== null) GM_setValue(KLUCZ_LOGIN, l.trim());
  });

  GM_registerMenuCommand('Zapomnij wybór oddziału i typu', () => {
    LISTY.forEach(l => GM_setValue(l.klucz, ''));
    LOG('wybór zapomniany');
  });

  const czekaj = (warunek, ms = 10000) => new Promise(ok => {
    const t0 = Date.now();
    (function krok() {
      const w = warunek();
      if (w || Date.now() - t0 > ms) return ok(w || null);
      setTimeout(krok, 100);
    })();
  });

  const widoczny = el => el && el.offsetParent !== null && !el.disabled;

  // Ręczny wybór (isTrusted) zapamiętujemy; opcja 0 to „-- WYBIERZ … --”.
  function zapamietujRecznie() {
    LISTY.forEach(l => {
      const s = l.sel();
      if (!s) return;
      s.addEventListener('change', e => {
        if (!e.isTrusted || s.selectedIndex <= 0) return;
        const tekst = s.options[s.selectedIndex].text.trim();
        GM_setValue(l.klucz, tekst);
        LOG('zapamiętano', l.klucz, '=', tekst);
      });
    });
  }

  // Wybór jak kliknięciem: ustawienie + bąbelkowe change (łapią je też handlery jQuery strony).
  function wybierz(s, tekst) {
    if (s.selectedIndex > 0) return true; // ktoś już wybrał — nie ruszamy
    const o = [...s.options].find(o => o.text.trim() === tekst);
    if (!o) { LOG('brak opcji', tekst); return false; }
    s.value = o.value;
    s.dispatchEvent(new Event('input', { bubbles: true }));
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  async function wpiszKod() {
    const kod = GM_getValue(KLUCZ, '');
    if (!kod) return;
    // Pole jest nieaktywne do wyboru typu — czekamy, aż strona je odblokuje.
    const pole = await czekaj(() => { const p = document.querySelector(SELEKTOR); return widoczny(p) && p; });
    // Sama wartość, bez zdarzeń input — te otwierałyby listę autouzupełniania strony.
    if (pole && !pole.value) pole.value = kod;
    LOG('kod', pole ? (pole.value ? 'jest' : 'pusty') : 'pole niedostępne');
  }

  // Strona przy każdej zmianie listy czyści pola tekstowe i hasło (clerr/clp),
  // a przy wczytaniu login/hasło są disabled — Firefox ich wtedy nie wypełnia.
  // Login wpisujemy sami; hasło zostaje Firefoksowi.
  async function wpiszLogin() {
    const login = GM_getValue(KLUCZ_LOGIN, '');
    if (!login) { LOG('brak zapamiętanego loginu — zaloguj się raz ręcznie'); return; }
    const pole = await czekaj(() => { const p = document.querySelector(LOGIN); return widoczny(p) && p; });
    if (!pole) { LOG('pole loginu niedostępne'); return; }
    if (!pole.value) {
      pole.value = login;
      // change (bez input — input otwiera autouzupełnianie strony), żeby Firefox mógł dobrać hasło.
      pole.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const haslo = document.querySelector(HASLO);
    // Firefox wypełnia hasła przy wczytaniu tylko w aktywnych polach (u nas disabled)
    // i ponownie, gdy w DOM pojawi się pole hasła — wkładamy więc to samo pole
    // jeszcze raz (ten sam element, handlery strony zostają).
    if (haslo && !haslo.value) {
      const rodzic = haslo.parentNode, nast = haslo.nextSibling;
      rodzic.removeChild(haslo);
      rodzic.insertBefore(haslo, nast);
      LOG('pole hasła wstawione ponownie');
    }
    if (haslo) haslo.focus();
    setTimeout(() => LOG('login', pole.value ? 'jest' : 'pusty', '| hasło', haslo && haslo.value ? 'wypełnione' : 'puste'), 1500);
  }

  // Login zapamiętujemy przy wysłaniu formularza (to, czym faktycznie się logujesz).
  function zapamietujLogin() {
    const f = document.querySelector(FORM);
    if (!f) return;
    f.addEventListener('submit', () => {
      const p = document.querySelector(LOGIN);
      const v = p && p.value.trim();
      if (v && v !== GM_getValue(KLUCZ_LOGIN, '')) { GM_setValue(KLUCZ_LOGIN, v); LOG('zapamiętano login'); }
    }, true);
  }

  async function start() {
    zapamietujRecznie();
    zapamietujLogin();
    // Co wypełnił Firefox przed wyborem list (strona wyczyści to przy change).
    const lp = document.querySelector(LOGIN), hp = document.querySelector(HASLO);
    const przed = { login: lp ? lp.value : '', haslo: hp ? hp.value : '' };
    LOG('przed wyborem: login', przed.login ? 'wypełniony' : 'pusty', lp && lp.disabled ? '(disabled)' : '',
        '| hasło', przed.haslo ? 'wypełnione' : 'puste', hp && hp.disabled ? '(disabled)' : '');
    for (const l of LISTY) {
      const tekst = GM_getValue(l.klucz, '');
      if (!tekst) { LOG('brak zapamiętanego', l.klucz, '— wybierz ręcznie raz'); break; }
      const s = await czekaj(() => { const s = l.sel(); return widoczny(s) && s; });
      if (!s) { LOG('lista niewidoczna', l.klucz); break; }
      if (!wybierz(s, tekst)) break;
      LOG('wybrano', l.klucz, '=', s.options[s.selectedIndex].text.trim());
    }
    await wpiszKod();
    // Odtwarzamy wpisane przez Firefoksa, jeśli strona wyczyściła (tylko w to samo pole).
    if (przed.login && lp && !lp.value) { lp.value = przed.login; LOG('odtworzono login z Firefoksa'); }
    if (przed.haslo && hp && !hp.value) { hp.value = przed.haslo; LOG('odtworzono hasło z Firefoksa'); }
    await wpiszLogin();
  }

  if (document.querySelector(FORM)) { start(); return; }
  // Formularz dorysowany później — czekamy chwilę i odpinamy obserwatora.
  const obs = new MutationObserver(() => {
    if (document.querySelector(FORM)) { obs.disconnect(); start(); }
  });
  obs.observe(document.body, { childList: true, subtree: true });
  setTimeout(() => obs.disconnect(), 10000);
})();
