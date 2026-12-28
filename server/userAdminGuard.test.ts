import { test } from "node:test";
import assert from "node:assert/strict";
import { canAdminister, targetIsProtected } from "./userAdminRules";

test("administra quien tiene el permiso exacto o es owner de soporte", () => {
  assert.equal(canAdminister([], false, "users.edit"), false);
  assert.equal(canAdminister(["users.view"], false, "users.edit"), false);
  assert.equal(canAdminister(["users.edit"], false, "users.edit"), true);
  assert.equal(canAdminister([], true, "roles.delete"), true);
});

test("una cuenta owner solo la modifica un owner", () => {
  assert.equal(targetIsProtected({ targetIsOwner: true, actorIsOwner: false }), true);
  assert.equal(targetIsProtected({ targetIsOwner: true, actorIsOwner: true }), false);
  assert.equal(targetIsProtected({ targetIsOwner: false, actorIsOwner: false }), false);
});
