# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: vast.spec.js >> viewmodel lab screenshot (arms + weapon)
- Location: tests/e2e/vast.spec.js:56:1

# Error details

```
Error: page.evaluate: TypeError: Cannot read properties of undefined (reading 'update')
    at http://localhost:4173/assets/index-DX0DSZft.js:4000:28169
    at http://localhost:4173/assets/index-DX0DSZft.js:4000:29348
    at Array.map (<anonymous>)
    at Object.armDebug (http://localhost:4173/assets/index-DX0DSZft.js:4000:26630)
    at eval (eval at evaluate (:377:30), <anonymous>:1:19)
    at UtilityScript.evaluate (<anonymous>:379:16)
    at UtilityScript.<anonymous> (<anonymous>:1:47)
```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - generic:
    - generic:
      - generic: 30 / 90
      - generic: AK-47
    - generic: WASD движение · SHIFT бег · SPACE прыжок · ЛКМ огонь · ПКМ прицел · R перезарядка · H оружие
```