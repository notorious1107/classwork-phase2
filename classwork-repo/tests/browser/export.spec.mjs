import { test, expect } from '@playwright/test';
import { readSheet } from 'read-excel-file/node';
import { withSite } from '../support/site.mjs';
import { seedAnalytics } from '../fixtures/analytics.mjs';

test('[browser-export] 浏览器下载本班成绩并回读文本学号、零分和空值', async ({ page }, info) => {
  await withSite({web:true}, async site => {
    const db = site.db(), {a,ids} = seedAnalytics(db);
    db.prepare("UPDATE users SET username='00007' WHERE id=?").run(ids.lin);
    db.prepare('UPDATE submissions SET score=0 WHERE assignment_id=? AND student_id=?').run(a,ids.lin);
    await page.request.post(site.webUrl()+'/api/login',{data:{username:'teacher',password:'Teacher123!'}});
    await page.goto(site.webUrl()+'/#/assignment/'+a+'?classId=1');
    const pending = page.waitForEvent('download');
    await page.locator('[data-action=export-grades]').click();
    const download = await pending, file = info.outputPath('grades.xlsx');
    expect(download.suggestedFilename()).toContain('一班');
    await download.saveAs(file);
    const rows = await readSheet(file);
    expect(rows.slice(1).map(r=>[r[0],r[2],r[6]])).toEqual([
      ['00007','一班',0],['nan','一班',100],['draft','一班',null],['blank','一班',null]
    ]);
  });
});
