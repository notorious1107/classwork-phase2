import { test, expect } from '@playwright/test';
import { withSite } from '../support/site.mjs';
import { client } from '../support/http.mjs';

test('[browser-drafts] 双窗口解决冲突，重登后在手机宽度跳到第五十题', async ({ context, page }) => {
  await withSite({web:true}, async site => {
    const api = client(site), teacher = await api.login('teacher');
    await api.request('/students',teacher,'POST',{name:'同学',username:'lin',password:'Student123!'});
    const paper = await api.request('/assignments',teacher,'POST',{title:'50题',questionCount:50});
    const base = site.webUrl(), url = base + '/#/assignment/' + paper.body.id;
    const signIn = () => context.request.post(base+'/api/login',{data:{username:'lin',password:'Student123!'}});
    await signIn();
    const other = await context.newPage();
    await Promise.all([other.goto(url),page.goto(url)]);
    await expect(other.locator('#answer-0')).toBeVisible();
    async function save(tab, value, status) {
      await tab.locator('#answer-0').fill(value);
      const response = tab.waitForResponse(r => r.url().endsWith('/draft') && r.status()===status);
      await tab.locator('[data-action=save]').click();
      await response;
    }
    await save(page,'1',200);
    await save(other,'2',409);
    other.once('dialog', dialog => dialog.accept());
    await other.locator('[data-action=load-saved-draft]').click();
    await expect(other.locator('#answer-0')).toHaveValue('1');
    await other.close();
    await context.request.post(base+'/api/logout');
    await page.reload(); await expect(page.locator('#login-form')).toBeVisible();
    await signIn(); await page.goto(url); await page.reload();
    await expect(page.locator('#answer-0')).toHaveValue('1');
    await page.setViewportSize({width:375,height:810});
    await page.locator('[data-submit]').click();
    await page.getByRole('button',{name:'第 50 题',exact:true}).click();
    await expect(page.locator('#answer-49')).toBeFocused();
    await page.locator('#answer-49').fill('0');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
