import { describe, expect, it } from "vitest";

import { keyHashOf } from "./keys.js";

// Public preprod addresses from deployments/ (no keys involved).
const feeAddress =
  "addr_test1qrex5xccf38urvgsmfrrl2ex97ppwaz4ys6vv874um5jcns2j0suhuxcsdvank0pmx9gvvwjcwht9yqdq7swgg0efhfswhds5k";
const contractor =
  "addr_test1qzk8pucdvjq8duxmwz8e323kv7e2xsnmxn90eq0cp20j66wk4q8t9pt35u3009fndv024qw7gd380k4rfruvrj9cw0sqturz9r";

describe("keyHashOf", () => {
  it("reads the payment key hash of a base address", () => {
    // The protocol deployment records this key as the one that launched it.
    expect(keyHashOf(feeAddress)).toBe("f26a1b184c4fc1b110da463fab262f821774552434c61fd5e6e92c4e");
  });

  it("gives 28 bytes of hex, different for different keys", () => {
    expect(keyHashOf(contractor)).toMatch(/^[0-9a-f]{56}$/);
    expect(keyHashOf(contractor)).not.toBe(keyHashOf(feeAddress));
  });

  it("refuses something that is not an address", () => {
    expect(() => keyHashOf("not an address")).toThrow();
  });
});
