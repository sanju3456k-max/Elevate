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

// React and react-dom/client are loaded dynamically inside runUiBot() after happyWin globals exist.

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
  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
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
        tests: [
          {
            id: 'bot_remedial_t1',
            title: 'Calculus Mock 1',
            topic: 'Calculus',
            difficulty: 'Medium',
            questions: [],
            timeLimitMinutes: 30,
          } as any,
          {
            id: 'bot_remedial_t2',
            title: 'Algebra Sprint 2',
            topic: 'Algebra',
            difficulty: 'Easy',
            questions: [],
            timeLimitMinutes: 20,
          } as any,
        ],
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
  assert(!allConsoleText.includes('Student Directory & Hardware Devices'), 'Roster removes bloated Student Directory & Hardware Devices heading');
  assert(!allConsoleText.includes('Overview of registered students'), 'Roster removes verbose enrolled overview description');
  const addStudentBtns = Array.from(container.querySelectorAll('button')).filter(
    (b) => (b.textContent || '').trim() === 'Add Student'
  );
  assert(addStudentBtns.length === 1, `Roster renders single clean Add Student button (found ${addStudentBtns.length})`);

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

  // Verify App Store tab inside MasterConsoleView has a scrollable container and responsive Save & Share buttons
  const storefrontBtn = Array.from(container.querySelectorAll('button')).find(
    (b) => (b.textContent || '').includes('App Store Page')
  ) as HTMLButtonElement | undefined;
  assert(Boolean(storefrontBtn), 'App Store Page nav button exists');
  storefrontBtn!.click();
  await flush(80);
  const storefrontScroller = document.getElementById('mc-storefront-scroll-container');
  assert(Boolean(storefrontScroller), 'MasterConsoleView storefront tab renders inside scrollable container');
  assert(
    (storefrontScroller?.className || '').includes('overflow-y-auto'),
    'MasterConsoleView storefront container has overflow-y-auto'
  );
  const savePublishBtn = document.getElementById('storefront-save-publish-btn');
  const shareBtn = document.getElementById('storefront-share-btn');
  assert(Boolean(savePublishBtn), 'Storefront toolbar renders Save & Publish button');
  assert(Boolean(shareBtn), 'Storefront toolbar renders Share button');
  assert(
    Boolean(storefrontScroller && savePublishBtn && !storefrontScroller.contains(savePublishBtn)),
    'Storefront toolbar is fixed above #mc-storefront-scroll-container so background never leaks above it'
  );

  // Verify Remedial tab has search bar for selecting tests (in All Batches global view)
  const { ALL_BATCHES_CONTEXT_ID } = await import('../src/lib/masterAccount');
  const batchSelect = container.querySelector('select[aria-label="Select Active Batch Context"]') as HTMLSelectElement | null;
  if (batchSelect) {
    const selectSetter = Object.getOwnPropertyDescriptor(happyWin.HTMLSelectElement.prototype, 'value')?.set;
    selectSetter?.call(batchSelect, ALL_BATCHES_CONTEXT_ID);
    batchSelect.dispatchEvent(new happyWin.Event('change', { bubbles: true }) as any);
    await flush(60);
  }
  const remedialBtn = Array.from(container.querySelectorAll('button')).find(
    (b) => (b.textContent || '').includes('Adaptive Remedial')
  ) as HTMLButtonElement | undefined;
  assert(Boolean(remedialBtn), 'Adaptive Remedial nav button exists');
  remedialBtn!.click();
  await flush(80);
  const remedialSearch = document.getElementById('remedial-test-search-input') as HTMLInputElement | null;
  assert(Boolean(remedialSearch), 'Remedial tab renders #remedial-test-search-input search bar');
  if (remedialSearch) {
    const nativeSetter = Object.getOwnPropertyDescriptor(happyWin.HTMLInputElement.prototype, 'value')?.set;
    nativeSetter?.call(remedialSearch, 'Algebra');
    remedialSearch.dispatchEvent(new happyWin.Event('input', { bubbles: true }) as any);
    await flush(60);
    const gridText = document.getElementById('remedial-source-tests-grid')?.textContent || '';
    assert(
      gridText.includes('Algebra Sprint 2') && !gridText.includes('Calculus Mock 1'),
      `Remedial search bar filters test selection grid accurately (got: ${gridText})`
    );
  }

  // Verify single Exit & Theme clicks fire cleanly
  themeButtons[0].click();
  exitButtons[0].click();
  assert(themeClicks === 1, 'Single Theme toggle button fires onToggleTheme');
  assert(exitClicks === 1, 'Single Exit button fires onBack');

  console.log('--- 4. <CreatePostModal /> & <NotificationsView /> Minimal English UI ---');
  const { CreatePostModal } = await import('../src/components/admin/CreatePostModal');
  const { NotificationsView } = await import('../src/components/notifications/NotificationsView');

  root.render(
    React.createElement(
      AppProvider,
      null,
      React.createElement(CreatePostModal, {
        isOpen: true,
        onClose: () => {},
        currentUser: mockMasterUser,
      })
    )
  );
  await flush(80);

  const postText = container.textContent || '';
  assert(!/[\u0900-\u097F]/.test(postText), 'CreatePostModal contains zero Hindi/Devanagari text');
  assert(!document.getElementById('close-broadcast-btn'), 'CreatePostModal removes duplicate close X button');
  assert(Boolean(document.getElementById('back-from-broadcast-btn')), 'CreatePostModal keeps single Back button');
  assert(!postText.includes('Universal Banner Dimensions Guide'), 'CreatePostModal removes bloated Universal Banner Dimensions Guide');
  assert(!postText.includes('Auto-Expiry Control'), 'CreatePostModal removes redundant Auto-Expiry Control subheading');
  assert(!postText.includes('Publish Campus Post'), 'CreatePostModal removes verbose header subtitle');
  assert(Boolean(document.getElementById('broadcast-upload-banner-btn')), 'CreatePostModal shows always-available Upload Banner button in Banner mode');
  assert(Boolean(container.querySelector('input[type="file"][accept="image/*"]')), 'CreatePostModal mounts image file input in Banner mode');

  // Switch to Course Batch & Notification modes and verify Upload Banner remains visible
  const batchModeBtn = Array.from(container.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Course Batch') as HTMLButtonElement | undefined;
  assert(Boolean(batchModeBtn), 'CreatePostModal has Course Batch mode button');
  batchModeBtn!.click();
  await flush(40);
  assert(Boolean(document.getElementById('broadcast-upload-banner-btn')), 'CreatePostModal keeps Upload/Replace Banner button visible in Course Batch mode');
  assert(Boolean(container.querySelector('input[type="file"][accept="image/*"]')), 'CreatePostModal keeps image file input in Course Batch mode');

  const notifModeBtn = Array.from(container.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Notification') as HTMLButtonElement | undefined;
  assert(Boolean(notifModeBtn), 'CreatePostModal has Notification mode button');
  notifModeBtn!.click();
  await flush(40);
  assert(Boolean(document.getElementById('broadcast-upload-banner-btn')), 'CreatePostModal keeps Upload/Replace Banner button visible in Notification mode');
  assert(Boolean(container.querySelector('input[type="file"][accept="image/*"]')), 'CreatePostModal keeps image file input in Notification mode');

  root.render(
    React.createElement(
      AppProvider,
      null,
      React.createElement(NotificationsView, {
        onBack: () => {},
        onNavigateTab: () => {},
        onOpenCreatePost: () => {},
      })
    )
  );
  await flush(80);
  const updatesText = container.textContent || '';
  assert(!/[\u0900-\u097F]/.test(updatesText), 'NotificationsView contains zero Hindi/Devanagari text');
  assert(!updatesText.includes('Allow Real-Time Notifications'), 'NotificationsView replaces verbose notification prompt with compact bar');

  console.log('--- 5. <InstitutePortalGate /> Localhost-only Guest Mode Guard ---');
  const { InstitutePortalGate } = await import('../src/components/auth/InstitutePortalGate');
  const { PRIMARY_WORKSPACE_ID } = await import('../src/lib/masterWorkspace');

  // On localhost:3000 -> Continue as Guest MUST be visible
  happyWin.happyDOM.setURL('http://localhost:3000/');
  root.render(
    React.createElement(InstitutePortalGate, {
      selectedInstituteId: PRIMARY_WORKSPACE_ID,
      onInstituteSelected: () => {},
      onContinueAsGuest: () => {},
      onSignIn: () => {},
    })
  );
  await flush(60);
  const localhostGateText = container.textContent || '';
  assert(localhostGateText.includes('Continue as Guest'), 'InstitutePortalGate allows Continue as Guest on localhost');

  // On production domain -> Continue as Guest MUST NOT be visible
  happyWin.happyDOM.setURL('https://labselevate.vercel.app/');
  root.render(
    React.createElement(InstitutePortalGate, {
      selectedInstituteId: PRIMARY_WORKSPACE_ID,
      onInstituteSelected: () => {},
      onContinueAsGuest: () => {},
      onSignIn: () => {},
    })
  );
  await flush(60);
  const prodGateText = container.textContent || '';
  assert(!prodGateText.includes('Continue as Guest'), 'InstitutePortalGate blocks Continue as Guest on production web domain');
  assert(prodGateText.includes('Admin Sign in with Google'), 'InstitutePortalGate keeps Admin Sign in with Google on production web domain');
  happyWin.happyDOM.setURL('http://localhost:3000/');

  console.log(`\n🎉 MASTER CONSOLE & SIDE DRAWER BOT VERIFIED (${checks}/${checks} CHECKS PASSED)!`);
  root.unmount();
  process.exit(0);
}

runUiBot().catch((err) => {
  console.error('❌ BOT CRASHED:', err);
  process.exit(1);
});
