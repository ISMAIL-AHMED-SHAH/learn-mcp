# Level 3: the screens in a real browser

2027-01-01, claude.ai in Chrome, against **production** (the same sample data as staging). Ismail Ahmed was signed in, sent the questions and took the pictures. Claude read the figures from the pictures and compared them with Ismail Ahmed's answers in `../oracle.md`.

| Oracle | Question in the chat | As | Screen | On the screen | Oracle's answer | Result | Picture |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 16 | How much extra did urgent buying cost us in December 2026? | Manager A, 1.1.2 | Dashboard, urgent buying | PKR 5,640 | 5640 | match | `16-urgent-buying.png` |
| 4 | Kya cheez khatam hone wali hai? | Staff A, 1.1.0 | Stock table | 6 products | 6 | match | `2-4-running-low.png` |
| 2 | the same | Staff A, 1.1.0 | Stock table | TAPE-48: 19 rolls | 19 | match | `2-4-running-low.png` |
| 6 | Show me purchase order 7. | Manager A, 1.1.0 | Purchase order | PKR 363,600 | 363600 | match | `6-order-7.png` |

ChatGPT shows the same figures for 16, 2, 4 and 6 (`../../chatgpt.png`, version 1.1.2).

**Not checked:** the console and the network calls, and the screens as Manager B. The answers for company B are checked at level 4.
