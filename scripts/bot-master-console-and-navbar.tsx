import { Window } from 'happy-dom';

const happyWin = new Window({ url: 'http://localhost:3000/', width: 1280, height: 1000 });
happyWin.document.open();
happyWin.document.write('<!DOCTYPE html><html><head></head><body></body></html>');
happyWin.document.close();
(globalThis as any).window = happyWin;
(globalThis as any).document = happyWin.document;
(globalThis as any).localStorage = happyWin.localStorage;
(globalThis as any).sessionStorage = happyWin.sessionStorage;
(globalThis as any).HTMLElement = happyWin.HTMLElement;
(globalThis as any).Element = happyWin.Element;
(globalThis as any).Node = happyWin.Node;
(globalThis as any).MutationObserver = happyWin.MutationObserver;
(globalThis as any).DOMParser = happyWin.DOMParser;
(globalThis as any).CustomEvent = happyWin.CustomEvent;
(globalThis as any).KeyboardEvent = happyWin.KeyboardEvent;
(globalThis as any).MouseEvent = happyWin.MouseEvent;
(globalThis as any).getComputedStyle = happyWin.getComputedStyle.bind(happyWin);
(globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as any;
(globalThis as any).cancelAnimationFrame = (id: any) => clearTimeout(id);
(globalThis as any).ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
(globalThis as any).IntersectionObserver = class IntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
if (!(happyWin as any).matchMedia) {
  (happyWin as any).matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
}
(globalThis as any).matchMedia = (happyWin as any).matchMedia;
(happyWin.HTMLElement.prototype as any).animate = () => ({
  finished: Promise.resolve(),
  cancel: () => {},
  play: () => {},
  pause: () => {},
  reverse: () => {},
  finish: () => {},
  onfinish: null,
  oncancel: null,
  addEventListener: () => {},
  removeEventListener: () => {},
});
(globalThis as any).localStorage.setItem('elevate_offline_local_only_mode', 'true');

import React from 'react';
import { createRoot } from 'react-dom/client';

let checks = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ BOT ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  checks++;
  console.log(`✅ ${msg}`);
}

const flush = (ms = 50) => new Promise((r) => setTimeout(r, ms));

async function runUiBot() {
  const { AppProvider } = await import('../src/lms/LmsContext');
  const { Navbar } = await import('../src/components/Navbar');
  const { MasterConsoleView } = await import('../src/components/MasterConsoleView');

  // Seed guest mode for guest profile popover test
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  console.log('--- 1. <Navbar /> Signed-In Profile Menu & Compact Side Drawer ---');
  const mockMasterUser: any = {
    uid: 'master_test_uid',
    email: 'sanju3456k@gmail.com',
    displayName: 'Sanju Master',
    photoURL: '',
  };

  root.render(
    React.createElement(
      AppProvider,
      null,
      React.createElement(Navbar, {
        activeTab: 'home',
        setActiveTab: () => {},
        currentUser: mockMasterUser,
        isAuthLoading: false,
        onSignIn: () => {},
        onSignOut: () => {},
        isDarkMode: false,
        onToggleTheme: () => {},
        onOpenSettings: () => {},
        onSwitchInstitute: () => {},
      })
    )
  );
  await flush(80);

  const profileTrigger = document.getElementById('profile-dropdown-trigger') as HTMLButtonElement | null;
  assert(Boolean(profileTrigger), 'Signed-in profile trigger renders');
  profileTrigger!.click();
  await flush(80);

  const bodyTextSignedIn = document.body.textContent || '';
  assert(!bodyTextSignedIn.includes('Switch Institute'), 'Signed-in Profile Menu omits Switch Institute button');
  assert(Boolean(document.getElementById('profile-settings-btn')), 'Signed-in Profile Menu retains Settings & Storage');

  // Close profile menu and open Side Drawer
  profileTrigger!.click();
  await flush(60);
  const drawerBtn = document.getElementById('open-nav-drawer-btn') as HTMLButtonElement | null;
  assert(Boolean(drawerBtn), 'Navbar Side Drawer toggle button present');
  drawerBtn!.click();
  await flush(100);

  const expectedDrawerIds = [
    'drawer-item-home',
    'drawer-item-notes-studio',
    'drawer-item-chatbot',
    'drawer-item-create',
    'drawer-item-custom-builder',
    'drawer-item-bulk-print',
    'drawer-item-master-console',
    'drawer-item-live-classes',
    'drawer-item-create-post',
    'drawer-item-settings',
    'drawer-theme-toggle-btn',
  ];
  for (const id of expectedDrawerIds) {
    assert(Boolean(document.getElementById(id)), `Compact Side Drawer renders #${id}`);
  }
  const drawerPanelText = document.querySelector('.drawer-panel')?.textContent || '';
  assert(!drawerPanelText.includes('Study Notes & HTML Studio'), 'Side Drawer removes Notes Studio verbose subtitle');
  assert(!drawerPanelText.includes('Offline mode, cloud backup, display scale'), 'Side Drawer removes Settings verbose subtitle');
  assert(!drawerPanelText.includes('Go Live & Manage Streams'), 'Side Drawer removes Live Classes verbose subtitle');

  // Close drawer cleanly
  const closeDrawerBtn = document.getElementById('close-nav-drawer-btn') as HTMLButtonElement | null;
  if (closeDrawerBtn) closeDrawerBtn.click();
  await flush(60);

  console.log('--- 2. <Navbar /> Guest Profile Popover omits Switch Institute ---');
  const { setAppInstituteGuestMode } = await import('../src/lib/masterWorkspace');
  setAppInstituteGuestMode(true);
  root.render(
    React.createElement(
      AppProvider,
      null,
      React.createElement(Navbar, {
        activeTab: 'home',
        setActiveTab: () => {},
        currentUser: null,
        isAuthLoading: false,
        onSignIn: () => {},
        onSignOut: () => {},
        isDarkMode: false,
        onToggleTheme: () => {},
        onOpenSettings: () => {},
        onSwitchInstitute: () => {},
      })
    )
  );
  await flush(80);

  const guestTrigger = document.getElementById('guest-profile-dropdown-trigger') as HTMLButtonElement | null;
  assert(Boolean(guestTrigger), 'Guest profile dropdown trigger renders');
  guestTrigger!.click();
  await flush(80);
  const guestPopoverText = document.getElementById('guest-profile-popover')?.textContent || '';
  assert(!guestPopoverText.includes('Switch Institute'), 'Guest Profile Popover omits Switch Institute button');
  assert(Boolean(document.getElementById('guest-profile-settings-btn')), 'Guest Profile Popover retains Settings & Storage');

  console.log('--- 3. <MasterConsoleView /> Minimal Chrome, Single Exit & Navigation ---');
  let exitClicks = 0;
  let themeClicks = 0;
  root.render(
    React.createElement(
      AppProvider,
      null,
      React.createElement(MasterConsoleView, {
        onBack: () => { exitClicks++; },
        tests: [],
        attempts: [],
        currentUserEmail: 'sanju3456k@gmail.com',
        currentUserName: 'Sanju Master',
        isDarkMode: false,
        onToggleTheme: () => { themeClicks++; },
        onOpenBatch: () => {},
      })
    )
  );
  await flush(120);

  const exitButtons = Array.from(container.querySelectorAll('button')).filter(
    (b) => (b.getAttribute('title') || '').includes('Exit Master Console')
  );
  assert(exitButtons.length === 1, `MasterConsoleView has exactly 1 Exit button (found ${exitButtons.length})`);

  const themeButtons = Array.from(container.querySelectorAll('button')).filter(
    (b) => (b.getAttribute('title') || '').includes('Toggle Theme') || (b.getAttribute('title') || '').includes('Dark/Light')
  );
  assert(themeButtons.length === 1, `MasterConsoleView has exactly 1 Theme toggle button (found ${themeButtons.length})`);

  const courseContentButtons = Array.from(container.querySelectorAll('button')).filter(
    (b) => /Course Content/i.test(b.textContent || '')
  );
  assert(courseContentButtons.length === 0, `MasterConsoleView removes all Course Content buttons (found ${courseContentButtons.length})`);

  const mobileHamburgerButtons = Array.from(container.querySelectorAll('button')).filter(
    (b) => (b.getAttribute('title') || '').includes('Open Navigation Menu')
  );
  assert(mobileHamburgerButtons.length === 0, `MasterConsoleView removes duplicate mobile hamburger drawer button`);

  const allConsoleText = container.textContent || '';
  assert(allConsoleText.includes('Students & Access'), 'MasterConsoleView renders Students & Access group');
  assert(allConsoleText.includes('Tests & Insights'), 'MasterConsoleView renders Tests & Insights group');
  assert(allConsoleText.includes('Platform'), 'MasterConsoleView renders Platform group');

  // Verify switching to Team & Access updates desktop breadcrumb
  const teamBtn = Array.from(container.querySelectorAll('button')).find(
    (b) => (b.textContent || '').includes('Team & Access')
  ) as HTMLButtonElement | undefined;
  assert(Boolean(teamBtn), 'Team & Access nav button exists');
  teamBtn!.click();
  await flush(60);
  assert(
    (container.textContent || '').includes('Team Admins & Institute Workspaces'),
    'Team & Access breadcrumb displays Team Admins & Institute Workspaces'
  );

  // Verify Security tab removes Decoupled Architecture promo banner
  const securityBtn = Array.from(container.querySelectorAll('button')).find(
    (b) => (b.textContent || '').includes('Security & Policies')
  ) as HTMLButtonElement | undefined;
  assert(Boolean(securityBtn), 'Security & Policies nav button exists');
  securityBtn!.click();
  await flush(60);
  const securityText = container.textContent || '';
  assert(!securityText.includes('Decoupled Architecture'), 'Security tab removes Decoupled Architecture promo banner');
  assert(!securityText.includes('Open Course Batches Catalog'), 'Security tab removes Open Course Batches Catalog button');

  // Verify single Exit & Theme clicks fire cleanly
  themeButtons[0].click();
  exitButtons[0].click();
  assert(themeClicks === 1, 'Single Theme toggle button fires onToggleTheme');
  assert(exitClicks === 1, 'Single Exit button fires onBack');

  console.log(`\n🎉 MASTER CONSOLE & SIDE DRAWER BOT VERIFIED (${checks}/${checks} CHECKS PASSED)!`);
  root.unmount();
  process.exit(0);
}

runUiBot().catch((err) => {
  console.error('❌ BOT CRASHED:', err);
  process.exit(1);
});
