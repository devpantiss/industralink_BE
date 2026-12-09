import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { testOutbox } from '../src/modules/email/email.service.js';
import { adminUser, app, authHeader, createEmployer, uniqueWord } from './helpers.js';

const API = '/api/v1';
type Auth = { Authorization: string };

afterAll(async () => {
  await prisma.$disconnect();
});

const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });
const randomPhone = () => `9${Math.floor(100_000_000 + Math.random() * 899_999_999)}`;

/** The newest code emailed to this address (it is in the subject). */
function lastCode(email: string) {
  const mail = testOutbox.filter((m) => m.to === email).at(-1);
  const code = mail?.subject.match(/^(\d{6}) /)?.[1];
  if (!mail || !code) throw new Error(`No code emailed to ${email}`);
  return { mail, code };
}
const mailCount = (email: string) => testOutbox.filter((m) => m.to === email).length;

/** Codes made "more than a minute ago", so a new one may be sent. */
const ageCodes = (userId: string, seconds = 61) =>
  prisma.emailCode.updateMany({ where: { userId }, data: { createdAt: new Date(Date.now() - seconds * 1000) } });

const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

async function signUp(name = 'Anil Munda <b>') {
  const email = `${uniqueWord()}@gmail.com`;
  const res = await request(app)
    .post(`${API}/auth/signup/worker`)
    .send({ name, phone: randomPhone(), email, password: 'safe-pass-1' })
    .expect(201);
  return { email, user: res.body.user, auth: bearer(res.body.token), body: res.body };
}

async function signUpHr() {
  const email = `${uniqueWord()}@konark-steel.in`;
  const res = await request(app)
    .post(`${API}/auth/signup/employer`)
    .send({ name: 'Priya Das', email, password: 'safe-pass-1', companyName: `Konark ${uniqueWord()}` })
    .expect(201);
  return { email, user: res.body.user, auth: bearer(res.body.token), body: res.body };
}

const confirm = (auth: Auth, code: string) => request(app).post(`${API}/auth/email/confirm`).set(auth).send({ code });
const sendCode = (auth: Auth) => request(app).post(`${API}/auth/email/send-code`).set(auth).send();
const forgot = (email: string) => request(app).post(`${API}/auth/password/forgot`).send({ email });
const reset = (body: object) => request(app).post(`${API}/auth/password/reset`).send(body);

describe('worker sign-up emails a code', () => {
  it('sends a clear email with the code in the subject, text and page', async () => {
    const { email, user, body } = await signUp();
    expect(body.emailCodeSent).toBe(true);
    expect(user.emailVerified).toBe(false);

    const { mail, code } = lastCode(email);
    expect(mail.subject).toBe(`${code} is your IndustriaLink code`);
    expect(mail.text).toContain(`Your code: ${code}`);
    expect(mail.text).toContain('10 minutes');
    expect(mail.html).toContain(code);
    expect(mail.html).toContain('Hi Anil,');
    expect(mail.html).toContain('IndustriaLink staff will never ask for it');
    expect(mail.html).not.toContain('<b>'); // names are escaped

    expect(mail.html).toContain('we never ask workers for money');

    const row = await prisma.emailCode.findFirstOrThrow({ where: { userId: user.id } });
    expect(row.codeHash).not.toContain(code); // only a hash is stored
  });
});

describe('HR sign-up emails a code too', () => {
  it('sends the code, without the workers-only money line, and the code confirms', async () => {
    const { email, user, auth, body } = await signUpHr();
    expect(body.emailCodeSent).toBe(true);
    expect(user.emailVerified).toBe(false);

    const { mail, code } = lastCode(email);
    expect(mail.subject).toBe(`${code} is your IndustriaLink code`);
    expect(mail.html).toContain('Hi Priya,');
    expect(mail.html).toContain('IndustriaLink staff will never ask for it');
    expect(mail.html).not.toContain('workers for money');

    expect((await confirm(auth, code).expect(200)).body.emailVerified).toBe(true);
  });
});

describe('confirm the email', () => {
  it('a wrong code says how many tries are left; the right one confirms', async () => {
    const { email, auth } = await signUp();
    const { code } = lastCode(email);

    const bad = await confirm(auth, wrong(code)).expect(422);
    expect(bad.body).toMatchObject({ code: 'WRONG_CODE', message: 'This code is not right. 4 tries left.' });

    const ok = await confirm(auth, `${code.slice(0, 3)} ${code.slice(3)}`).expect(200); // spaces are fine
    expect(ok.body.emailVerified).toBe(true);
    expect((await request(app).get(`${API}/auth/me`).set(auth)).body.emailVerified).toBe(true);

    await confirm(auth, code).expect(200); // asking again is harmless
    expect((await sendCode(auth).expect(409)).body.code).toBe('ALREADY_VERIFIED');
  });

  it('"send again" waits a minute, and then only the newest code works', async () => {
    const { email, user, auth } = await signUp();
    const first = lastCode(email).code;

    const tooSoon = await sendCode(auth).expect(429);
    expect(tooSoon.body.code).toBe('WAIT_TO_RESEND');
    expect(tooSoon.body.message).toMatch(/^Please wait \d+ seconds/);

    await ageCodes(user.id);
    expect((await sendCode(auth).expect(200)).body).toEqual({ resendInSeconds: 60 });
    const second = lastCode(email).code;
    expect(mailCount(email)).toBe(2);

    if (first !== second) await confirm(auth, first).expect(422);
    await confirm(auth, second).expect(200);
  });

  it('5 wrong tries lock the code, even for the right digits', async () => {
    const { email, auth } = await signUp();
    const { code } = lastCode(email);
    for (let i = 0; i < 4; i++) await confirm(auth, wrong(code)).expect(422);
    expect((await confirm(auth, wrong(code)).expect(422)).body.code).toBe('CODE_LOCKED');
    expect((await confirm(auth, code).expect(422)).body.code).toBe('CODE_LOCKED');
  });

  it('a code stops working after 10 minutes', async () => {
    const { email, user, auth } = await signUp();
    const { code } = lastCode(email);
    await prisma.emailCode.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await confirm(auth, code).expect(422)).body.code).toBe('CODE_EXPIRED');
  });

  it('at most 5 codes an hour', async () => {
    const { user, auth } = await signUp();
    for (let i = 0; i < 4; i++) {
      await ageCodes(user.id);
      await sendCode(auth).expect(200);
    }
    await ageCodes(user.id);
    expect((await sendCode(auth).expect(429)).body.code).toBe('TOO_MANY_CODES');
  });

  it('checks the code format', async () => {
    const { auth } = await signUp();
    const res = await confirm(auth, '12ab').expect(422);
    expect(res.body.message).toContain('Enter the 6-digit code from the email.');
  });

  it('is for workers and HR, not admins', async () => {
    await sendCode(await authHeader(await adminUser())).expect(403);
  });
});

describe('forgot password (workers and HR)', () => {
  it('emails a reset code; the code sets a new password and logs out other devices', async () => {
    const { email, auth: oldDevice } = await signUp();
    const res = await forgot(email.toUpperCase()).expect(200);
    expect(res.body).toEqual({ ok: true, resendInSeconds: 60 });

    const { mail, code } = lastCode(email);
    expect(mail.subject).toBe(`${code} is your IndustriaLink password reset code`);
    expect(mail.text).toContain("Didn't ask for this?");

    expect((await reset({ email, code: wrong(code), password: 'new-pass-22' }).expect(422)).body.code).toBe('WRONG_CODE');
    const done = await reset({ email, code, password: 'new-pass-22' }).expect(200);
    expect(done.body.token).toBeTruthy();
    expect(done.body.user.emailVerified).toBe(true); // the code proved the email is theirs

    await request(app).get(`${API}/auth/me`).set(oldDevice).expect(401);
    await request(app).post(`${API}/auth/login`).send({ email, password: 'safe-pass-1' }).expect(401);
    await request(app).post(`${API}/auth/login`).send({ email, password: 'new-pass-22' }).expect(200);

    // A code works once.
    expect((await reset({ email, code, password: 'other-pass-33' }).expect(422)).body.code).toBe('CODE_EXPIRED');
  });

  it('HR resets by code too, also while the company waits for approval', async () => {
    const { user: hr } = await createEmployer(); // status "pending" until the company is approved
    const email = hr.email!;
    await prisma.user.update({ where: { id: hr.id }, data: { passwordHash: null } });
    expect((await forgot(email).expect(200)).body).toEqual({ ok: true, resendInSeconds: 60 });

    const { mail, code } = lastCode(email);
    expect(mail.subject).toBe(`${code} is your IndustriaLink password reset code`);
    expect(mail.html).not.toContain('workers for money');

    const done = await reset({ email, code, password: 'new-pass-22' }).expect(200);
    expect(done.body.user.role).toBe('employer');
    await request(app).post(`${API}/auth/login`).send({ email, password: 'new-pass-22' }).expect(200);
  });

  it('answers the same for unknown emails, admins, and blocked accounts, and sends nothing', async () => {
    const unknown = `${uniqueWord()}@gmail.com`;
    expect((await forgot(unknown).expect(200)).body).toEqual({ ok: true, resendInSeconds: 60 });
    expect(mailCount(unknown)).toBe(0);

    const admin = await adminUser();
    await forgot(admin.email!).expect(200);
    expect(mailCount(admin.email!)).toBe(0);

    const { email, user } = await signUp();
    await prisma.user.update({ where: { id: user.id }, data: { status: 'blocked' } });
    await forgot(email).expect(200);
    expect(mailCount(email)).toBe(1); // only the sign-up email
  });

  it('asking twice in a minute still answers the same (no second email)', async () => {
    const { email } = await signUp();
    await forgot(email).expect(200);
    await forgot(email).expect(200);
    expect(mailCount(email)).toBe(2); // sign-up + one reset
  });

  it('a reset code for an unknown email is simply "expired"', async () => {
    const res = await reset({ email: `${uniqueWord()}@gmail.com`, code: '123456', password: 'new-pass-22' }).expect(422);
    expect(res.body.code).toBe('CODE_EXPIRED');
  });

  it('a sign-up code does not reset the password', async () => {
    const { email } = await signUp();
    const { code } = lastCode(email);
    expect((await reset({ email, code, password: 'new-pass-22' }).expect(422)).body.code).toBe('CODE_EXPIRED');
  });
});
