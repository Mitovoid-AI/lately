import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";

import { NOW } from "../../test/fixtures";
import { demoApi, renderWithProviders } from "../../test/render";
import { ApiKeysScreen, keyStatus } from "../ApiKeysScreen";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Link: require("../../test/expoRouterMock").mockLink(() => mockRouter),
}));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: NOW, advanceTimers: true });
});
afterEach(() => jest.useRealTimers());

test("without Pro it says keys are part of Lately Pro and offers it", async () => {
  await renderWithProviders(<ApiKeysScreen />);
  expect(await screen.findByText("Part of Lately Pro")).toBeTruthy();
  expect(screen.queryByLabelText("Key name")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Get Lately Pro" }));
  expect(mockRouter.push).toHaveBeenCalledWith("/pro");
});

test("on Pro a key is made, shown once with Copy, then listed by its prefix", async () => {
  const api = demoApi();
  api.setPlan("pro");
  const create = jest.spyOn(api, "createApiKey");
  await renderWithProviders(<ApiKeysScreen />, { api });
  await fireEvent.changeText(await screen.findByLabelText("Key name"), "Claude");
  await fireEvent.press(screen.getByRole("button", { name: "Create key" }));
  expect(create).toHaveBeenCalledWith("Claude");
  const secret = (await create.mock.results[0].value).secret as string;
  expect(await screen.findByText(secret)).toBeTruthy();
  expect(screen.getByText(/won't show it again/)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Copy key" }));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(secret);
  await fireEvent.press(screen.getByRole("button", { name: "Done" }));
  expect(screen.queryByText(secret)).toBeNull();
  expect(await screen.findByText(`${secret.slice(0, 12)}…`)).toBeTruthy();
  expect(screen.getByText("Made today · never used")).toBeTruthy();
});

test("revoking asks first, then the key shows as revoked", async () => {
  const api = demoApi();
  api.setPlan("pro");
  const { key } = await api.createApiKey("Old script");
  const revoke = jest.spyOn(api, "revokeApiKey");
  await renderWithProviders(<ApiKeysScreen />, { api });
  await fireEvent.press(await screen.findByRole("button", { name: "Revoke" }));
  expect(screen.getByText("Revoke “Old script”?")).toBeTruthy();
  await fireEvent.press(screen.getAllByRole("button", { name: "Revoke" }).at(-1)!);
  expect(revoke).toHaveBeenCalledWith(key.id);
  expect(await screen.findByText("Revoked today")).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Revoke" })).toBeNull());
});

test("past five active keys it says to revoke one", async () => {
  const api = demoApi();
  api.setPlan("pro");
  for (let i = 0; i < 5; i++) await api.createApiKey(`k${i}`);
  await renderWithProviders(<ApiKeysScreen />, { api });
  await fireEvent.changeText(await screen.findByLabelText("Key name"), "one more");
  await fireEvent.press(screen.getByRole("button", { name: "Create key" }));
  expect(await screen.findByText("You can have 5 keys at a time. Revoke one first.")).toBeTruthy();
});

test("the MCP address can be copied for Claude", async () => {
  const api = demoApi();
  api.setPlan("pro");
  await renderWithProviders(<ApiKeysScreen />, { api });
  await fireEvent.press(await screen.findByRole("button", { name: "Copy address" }));
  expect((Clipboard.setStringAsync as jest.Mock).mock.calls[0][0]).toMatch(/\/mcp$/);
});

test("a key row says when it was made, last used, or revoked", () => {
  const base = { id: "k", name: "n", prefix: "lately_abcde", created_at: new Date(NOW).toISOString() };
  expect(keyStatus({ ...base, last_used_at: null, revoked_at: null }, NOW)).toBe("Made today · never used");
  expect(keyStatus({ ...base, last_used_at: new Date(NOW).toISOString(), revoked_at: null }, NOW)).toBe(
    "Made today · last used today",
  );
  expect(keyStatus({ ...base, last_used_at: null, revoked_at: new Date(NOW).toISOString() }, NOW)).toBe("Revoked today");
});
