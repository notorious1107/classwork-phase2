import { test, expect } from '@playwright/test';
import { withSite } from '../support/site.mjs';
import { client } from '../support/http.mjs';

test('[browser-classroom] 教师预览发布，学生交卷后按班回看', async ({ page, browser }) => {
  await withSite({web:true}, async site => {
    const api = client(site), cookie = await api.login('teacher');
    await api.request('/students', cookie, 'POST', {name:'小林',username:'lin',password:'Student123!'});
    const errors = [], scripts = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => { if (response.url().endsWith('.mjs')) scripts.push([new URL(response.url()).pathname, response.status(),response.headers()['content-type']]); });
    await page.goto(site.webUrl());
    await page.locator('[name=username]').fill('teacher');
    await page.locator('[name=password]').fill('Teacher123!');
    await page.locator('#login-form button').click();
    await page.locator('[name=title]').fill('浏览器计算卷');
    await page.locator('#publish-form button[type=submit]').click();
    await page.locator('[data-action=confirm-preview]').click();
    await expect(page.locator('.report-stats')).toBeVisible();
    const context = await browser.newContext();
    try {
      await context.request.post(site.webUrl()+'/api/login',{data:{username:'lin',password:'Student123!'}});
      const student = await context.newPage();
      await student.goto(site.webUrl());
      await student.locator('.student-card').click();
      await student.locator('#answer-0').fill('0');
      await student.locator('[data-submit]').click();
      await student.locator('#confirm-submit').click();
      await expect(student.locator('.score-stamp')).toBeVisible();
      await page.reload();
      await expect(page.locator('.report-stats')).toBeVisible();
      await expect(page.locator('tbody')).toContainText('已批改');
      const shared = ['mount-app', 'api-client', 'navigation', 'ui', 'paper-summary', 'deadline', 'recovery', 'draft-session'];
      const pages = ['session', 'teacher-publish', 'teacher-roster', 'teacher-records', 'teacher-calendar', 'teacher-analytics',
        'teacher-report', 'student-home', 'student-mistakes', 'student-work'];
      const expected = ['/app.mjs', ...shared.map(name => '/modules/' + name + '.mjs'),
        ...pages.map(name => '/modules/pages/' + name + '.mjs')];
      expect([...new Set(scripts.map(([path]) => path))].sort()).toEqual(expected.sort());
      for (const [,status,mime] of scripts) { expect(status).toBe(200); expect(mime).toContain('javascript'); }
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  });
});
