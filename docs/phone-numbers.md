# Phone numbers and networks

```ts
import { parsePhone, detectNetwork, isValidPhone, normalizeNetwork } from "momo-ghana";

parsePhone("+233 (0) 24 123 4567");
// { msisdn: "233241234567", e164: "+233241234567", local: "0241234567", network: "mtn" }

detectNetwork("0501234567");   // "telecel"
isValidPhone("0302123456");    // false: a landline
normalizeNetwork("Vodafone Cash"); // "telecel"
```

```python
from momo_ghana import parse_phone, detect_network
parse_phone("0271234567").network  # "at"
```

## Accepted formats

`0241234567`, `024 123 4567`, `024-123-4567`, `(024) 123 4567`, `+233241234567`, `233241234567`, `00233241234567`, `+233 (0) 24 123 4567` and the bare nine digits `241234567`. Letters and other symbols are rejected rather than stripped, so `024 123 4567 ext 2` is an error, not a silently different number.

## Prefixes

From the National Communications Authority numbering plan:

| Network | Prefixes |
|---|---|
| MTN | 024, 025, 053, 054, 055, 059 |
| Telecel (formerly Vodafone) | 020, 050 |
| AT (formerly AirtelTigo) | 026, 027, 056, 057 |
| No supported wallet | 023 (Glo), 028 (Expresso, closed) |

Numbers that start with another prefix are rejected as invalid.

## Ported numbers

Ghana has mobile number portability, so a prefix tells you which network *issued* the number, not where it is today. If a customer tells you their `020` number is now on MTN, pass `network: "mtn"` and the prefix is ignored. A good checkout lets the customer pick their network, pre-selected from the prefix.

## Formats each provider expects

| Provider | Format sent |
|---|---|
| MTN | `233241234567` (`msisdn`) |
| Paystack | `0241234567` (`local`) |

Results always report the phone as `msisdn`.
