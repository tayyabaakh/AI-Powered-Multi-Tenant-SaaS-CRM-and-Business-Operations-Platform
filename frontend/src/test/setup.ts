import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach, expect } from 'vitest';

// Leaves room for slow CI machines; passing tests do not wait.
configure({ asyncUtilTimeout: 5000 });

// jsdom has no layout to scroll.
window.scrollTo = () => {};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  // Nothing in the app may leave a trace of a session in the browser.
  expect({ ...localStorage, ...sessionStorage }).toEqual({});
});
