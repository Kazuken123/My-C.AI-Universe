import { test, expect } from '@playwright/test';

const TEST_USERNAME = `e2e_pilot_${Date.now()}`;
const TEST_PASSWORD = 'PlaywrightPass123!';
const CREATED_CHAR_NAME = 'Astra E2E Navigator';
const CREATED_PERSONA_NAME = 'Commander Vega';

test.describe.serial('Core Universe E2E Journeys', () => {
  test('1. Discover (/) renders character catalog and supports navigation', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#main-workspace')).toBeVisible();
    await expect(page.getByPlaceholder(/search/i).first()).toBeVisible();

    // Seeded characters from isolated SQLite should render
    await expect(page.locator('a[href^="/chat/"]').first()).toBeVisible();
  });

  test('2. Stories (/stories) renders story worlds catalog', async ({ page }) => {
    await page.goto('/stories');
    await expect(page.locator('#main-workspace')).toBeVisible();
    await expect(page.getByRole('heading', { name: /story/i }).first()).toBeVisible();
  });

  test('3. Auth (/auth) registers a user, signs out, and signs back in', async ({ page }) => {
    await page.goto('/auth?mode=signup');
    await expect(page.getByRole('heading', { name: /create universe account/i })).toBeVisible();

    await page.getByLabel(/username/i).fill(TEST_USERNAME);
    await page.locator('input[type="password"]').nth(0).fill(TEST_PASSWORD);
    await page.locator('input[type="password"]').nth(1).fill(TEST_PASSWORD);

    await page.getByRole('button', { name: /create account/i }).last().click();

    // Redirects back to Discover after registration
    await expect(page).toHaveURL(/\/$/);

    // Visiting /auth shows signed-in state
    await page.goto('/auth');
    await expect(page.getByRole('heading', { name: /you are signed in/i })).toBeVisible();
    await expect(page.getByText(`@${TEST_USERNAME}`)).toBeVisible();

    // Sign out and sign back in
    await page.getByRole('button', { name: /sign out of account/i }).click();
    await expect(page.getByRole('heading', { name: /sign in to universe/i })).toBeVisible();

    await page.locator('#login-username').fill(TEST_USERNAME);
    await page.locator('#login-password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /^sign in$/i }).last().click();

    await expect(page).toHaveURL(/\/$/);
  });

  test('4. Studio (/create) creates a character and chats with deterministic offline AI', async ({ page }) => {
    // Sign in first via /auth
    await page.goto('/auth');
    await page.locator('#login-username').fill(TEST_USERNAME);
    await page.locator('#login-password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /^sign in$/i }).last().click();
    await expect(page).toHaveURL(/\/$/);

    // Navigate to Studio (/create)
    await page.goto('/create');
    await expect(page.locator('#main-workspace')).toBeVisible();

    await page.locator('input[required]').first().fill(CREATED_CHAR_NAME);
    await page.locator('textarea[required]').first().fill('*Waves from the bridge.* Ready for launch.');

    await page.getByRole('button', { name: /save and start scene/i }).click();

    // Navigates into the new character's chat workspace
    await expect(page).toHaveURL(/\/chat\//);
    await expect(page.getByRole('heading', { name: CREATED_CHAR_NAME })).toBeVisible();

    // Send a message and verify deterministic offline AI response renders
    const chatInput = page.locator('textarea').first();
    await chatInput.fill('Status report, Astra!');
    await chatInput.press('Enter');

    await expect(
      page.locator('#main-workspace').getByText(/deterministic offline/i).first()
    ).toBeVisible();

    // Verify Saved Chats (/chats) lists the persisted conversation
    await page.goto('/chats');
    await expect(
      page.locator('#main-workspace').getByRole('link', { name: CREATED_CHAR_NAME, exact: true })
    ).toBeVisible();
    await expect(page.locator('#main-workspace').getByRole('link', { name: /resume/i }).first()).toBeVisible();
  });

  test('5. Personas (/personas) registers a custom persona for the signed-in user', async ({ page }) => {
    await page.goto('/auth');
    await page.locator('#login-username').fill(TEST_USERNAME);
    await page.locator('#login-password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /^sign in$/i }).last().click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto('/personas');
    await expect(page.getByRole('heading', { name: /your personas/i })).toBeVisible();

    await page.locator('#persona-name').fill(CREATED_PERSONA_NAME);
    await page.locator('#persona-description, textarea').first().fill('Lead orbital navigator on the flagship.');
    await page.getByRole('button', { name: /register|save|create/i }).first().click();

    await expect(page.getByText(CREATED_PERSONA_NAME).first()).toBeVisible();
  });

  test('6. Invalid URL renders styled 404 not-found.tsx with link back to Discover', async ({ page }) => {
    const response = await page.goto('/this-coordinate-does-not-exist-404');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: /page not found/i })).toBeVisible();

    const backLink = page.getByRole('link', { name: /back to discover/i });
    await expect(backLink).toHaveAttribute('href', '/');
    await backLink.click();
    await expect(page).toHaveURL(/\/$/);
  });
});
