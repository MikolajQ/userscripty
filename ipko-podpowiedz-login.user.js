// ==UserScript==
// @name         iPKO - podpowiedź loginu
// @namespace    http://tampermonkey.net/
// @version      1.0.1
// @updateURL    https://raw.githubusercontent.com/MikolajQ/userscripty/main/ipko-podpowiedz-login.user.js
// @downloadURL  https://raw.githubusercontent.com/MikolajQ/userscripty/main/ipko-podpowiedz-login.user.js
// @description  Logowanie do iPKO: w polu „numer klienta lub login” podpowiada zapamiętane loginy. Login wpisany ręcznie zostaje zapamiętany po kliknięciu „Dalej”. Hasła nie zapamiętuje.
// @match        https://www.ipko.pl/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // Repo jest publiczne — loginy nie są w kodzie, tylko w pamięci Violentmonkeya.
  const KLUCZ = 'ipko_loginy';
  // Klasy i id pola są losowe; stałe są: formularz, klasa „Login” i placeholder.
  const SELEKTOR = 'form .Login input';

  // Sprawdzane przy każdym zdarzeniu, nie tylko raz: React może użyć tego
  // samego elementu na pole hasła, a hasła nie wolno zapamiętać.
  const poleLoginu = (i) =>
    i.isConnected && i.type === 'text' && /login/i.test(i.placeholder);

  const wczytaj = () => {
    const v = GM_getValue(KLUCZ, []);
    return Array.isArray(v) ? v : [];
  };
  const zapisz = (lista) => GM_setValue(KLUCZ, lista);

  const poprawnyLogin = (s) =>
    typeof s === 'string' && s.length >= 3 && s.length <= 40 && !/[\s*•●·]/.test(s);

  function zapamietaj(login) {
    if (!poprawnyLogin(login)) return;
    // Ostatnio użyty na początek listy.
    zapisz([login, ...wczytaj().filter((l) => l !== login)].slice(0, 10));
  }

  GM_registerMenuCommand('Dodaj login do podpowiedzi', () => {
    const login = (prompt('Numer klienta lub login (nie hasło):') || '').trim();
    if (!login) return;
    if (!poprawnyLogin(login)) { alert('Niepoprawny login.'); return; }
    zapamietaj(login);
  });
  GM_registerMenuCommand('Wyczyść zapamiętane loginy', () => {
    if (confirm('Usunąć wszystkie zapamiętane loginy (' + wczytaj().length + ')?')) zapisz([]);
  });

  const style = document.createElement('style');
  style.textContent = `
    .ipko-login-lista {
      position: absolute; z-index: 10000; margin: 0; padding: 4px 0; list-style: none;
      box-sizing: border-box; background: #fff; color: #000; border: 1px solid #8a94a6;
      border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,.18);
      font-size: 16px; line-height: 28px;
    }
    .ipko-login-lista[hidden] { display: none; }
    .ipko-login-lista li { padding: 4px 16px; cursor: pointer; }
    .ipko-login-lista li.aktywny, .ipko-login-lista li:hover { background: #e6f0fb; color: #003574; }
  `;
  document.head.appendChild(style);

  // Natywny setter omija śledzenie wartości przez Reacta — bez tego React
  // zignorowałby zdarzenie input i przywrócił puste pole.
  function ustawWartosc(input, wartosc) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    // Pole ma fokus od razu po otwarciu strony, ale iPKO kasuje wszystko, co
    // do niego trafi przed pierwszym zdarzeniem click — stąd click najpierw.
    input.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    setter.call(input, wartosc);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function podepnij(input) {
    if (input.dataset.ipkoLogin || !poleLoginu(input)) return;
    input.dataset.ipkoLogin = '1';

    const ul = document.createElement('ul');
    ul.className = 'ipko-login-lista';
    ul.hidden = true;
    document.body.appendChild(ul);
    let aktywny = -1;

    function schowaj() { ul.hidden = true; }
    function podswietl() {
      [...ul.children].forEach((li, i) => li.classList.toggle('aktywny', i === aktywny));
    }
    function pokaz() {
      if (!poleLoginu(input)) { schowaj(); return; }
      const tekst = input.value;
      const pasujace = wczytaj().filter((l) =>
        l !== tekst && l.toLowerCase().startsWith(tekst.toLowerCase()));
      ul.replaceChildren(...pasujace.map((l) => {
        const li = document.createElement('li');
        li.textContent = l;
        // mousedown zamiast click — przed blur pola, które schowałoby listę.
        li.addEventListener('mousedown', (e) => { e.preventDefault(); wybierz(l); });
        return li;
      }));
      if (!pasujace.length) { schowaj(); return; }
      aktywny = 0;
      podswietl();
      // Ramkę rysuje element nadrzędny pola, więc do niego równamy listę.
      const r = input.parentElement.getBoundingClientRect();
      ul.style.left = (r.left + window.scrollX) + 'px';
      ul.style.top = (r.bottom + window.scrollY + 2) + 'px';
      ul.style.minWidth = r.width + 'px';
      ul.hidden = false;
    }
    function wybierz(login) {
      if (poleLoginu(input)) ustawWartosc(input, login);
      schowaj();
    }

    input.addEventListener('focus', pokaz);
    input.addEventListener('click', pokaz);
    input.addEventListener('input', pokaz);
    input.addEventListener('blur', schowaj);
    input.addEventListener('keydown', (e) => {
      if (ul.hidden) return;
      const n = ul.children.length;
      if (e.key === 'ArrowDown') { aktywny = (aktywny + 1) % n; podswietl(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { aktywny = (aktywny - 1 + n) % n; podswietl(); e.preventDefault(); }
      else if (e.key === 'Enter' || e.key === 'Tab') {
        wybierz(ul.children[aktywny].textContent);
        if (e.key === 'Enter') e.preventDefault();
      } else if (e.key === 'Escape') schowaj();
    });

    // Zapamiętujemy dopiero przy „Dalej” (klik lub Enter), nie w trakcie pisania.
    const naWyslanie = (e) => {
      if (e.target.contains(input) && poleLoginu(input)) zapamietaj(input.value.trim());
      schowaj();
    };
    document.addEventListener('submit', naWyslanie, true);

    if (document.activeElement === input) pokaz();

    // SPA: po zniknięciu pola sprzątamy listę.
    const sprzatacz = new MutationObserver(() => {
      if (input.isConnected) return;
      ul.remove();
      sprzatacz.disconnect();
      document.removeEventListener('submit', naWyslanie, true);
    });
    sprzatacz.observe(document.body, { childList: true, subtree: true });
  }

  const skanuj = () => document.querySelectorAll(SELEKTOR).forEach(podepnij);
  new MutationObserver(skanuj).observe(document.body, { childList: true, subtree: true });
  skanuj();
})();
