#include "hookapi.h"

#define KEYS_LEN 1216

int64_t hook(uint32_t reserved) {
    _g(1, 1);

    if (otxn_type() != ttINVOKE)
        rollback(SBUF("OrbitChat: Invoke only"), 1);

    uint8_t op[3];
    if (otxn_param(SBUF(op), "OP", 2) != 3)
        rollback(SBUF("OrbitChat: missing OP"), 2);

    if (otxn_slot(1) < 0)
        rollback(SBUF("OrbitChat: slot err"), 3);

    // REG Blob = X25519 public key (32) || ML-KEM-768 public key (1184) || optional nickname.
    if (op[0] == 'R' && op[1] == 'E' && op[2] == 'G') {
        uint8_t data[KEYS_LEN + 24 + 2];
        if (slot_subfield(1, sfBlob, 2) < 0)
            rollback(SBUF("OrbitChat: no Blob"), 10);
        int64_t size = slot(SBUF(data), 2);
        if (size < KEYS_LEN + 2 || size > KEYS_LEN + 26)
            rollback(SBUF("OrbitChat: bad registration"), 11);
        int64_t n = 193 + (data[0] - 193) * 256 + data[1];
        if (data[0] < 193 || data[0] > 240 || n != size - 2)
            rollback(SBUF("OrbitChat: bad registration"), 11);

        for (int i = KEYS_LEN; GUARD(24), i < n; ++i) {
            uint8_t c = data[i + 2];
            int ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                     (c >= '0' && c <= '9') || c == '_' || c == '-' || c == ' ';
            if (!ok || (c == ' ' && (i == KEYS_LEN || i == n - 1)))
                rollback(SBUF("OrbitChat: bad nickname"), 12);
        }
        if (slot_subfield(1, sfMemos, 3) >= 0)
            rollback(SBUF("OrbitChat: unexpected Memos"), 13);

        accept(SBUF("OrbitChat: registration accepted"), 0);
    }

    // DEL: one encrypted marker; no public recipient, Blob, or stored state.
    if (op[0] == 'D' && op[1] == 'E' && op[2] == 'L') {
        uint8_t buf[162];
        if (slot_subfield(1, sfBlob, 2) >= 0)
            rollback(SBUF("OrbitChat: DEL Blob"), 30);
        if (otxn_param(buf, sizeof(buf), "TO", 2) != DOESNT_EXIST)
            rollback(SBUF("OrbitChat: DEL TO"), 31);
        if (slot_subfield(1, sfHookParameters, 2) < 0 || slot_count(2) != 1)
            rollback(SBUF("OrbitChat: DEL parameters"), 31);

        uint8_t memos[168];
        int64_t ml = otxn_field(SBUF(memos), sfMemos);
        if (ml < 9)
            rollback(SBUF("OrbitChat: DEL memo required or too large"), 32);
        if (memos[0] != 0xEA || memos[1] != 0x7C || memos[2] != 3 ||
            memos[3] != 'O' || memos[4] != 'C' || memos[5] != 'D')
            rollback(SBUF("OrbitChat: bad DEL memo"), 33);
        if (memos[6] != 0x7D || memos[7] < 41 || memos[7] > 160 ||
            ml != 9 + memos[7] || memos[ml - 1] != 0xE1)
            rollback(SBUF("OrbitChat: bad DEL memo size"), 34);

        accept(SBUF("OrbitChat: deletion marker accepted"), 0);
    }

    // GRP: public group catalog announcement; one OGR memo (60..380 B), no Blob, no TO, no state.
    if (op[0] == 'G' && op[1] == 'R' && op[2] == 'P') {
        uint8_t dummy[20];
        if (slot_subfield(1, sfBlob, 2) >= 0)
            rollback(SBUF("OrbitChat: GRP Blob"), 40);
        if (otxn_param(dummy, sizeof(dummy), "TO", 2) != DOESNT_EXIST)
            rollback(SBUF("OrbitChat: GRP TO"), 41);
        if (slot_subfield(1, sfHookParameters, 2) < 0 || slot_count(2) != 1)
            rollback(SBUF("OrbitChat: GRP parameters"), 41);

        uint8_t memos[400];
        int64_t ml = otxn_field(SBUF(memos), sfMemos);
        if (ml < 10)
            rollback(SBUF("OrbitChat: GRP memo required or too large"), 42);
        if (memos[0] != 0xEA || memos[1] != 0x7C || memos[2] != 3 ||
            memos[3] != 'O' || memos[4] != 'G' || memos[5] != 'R')
            rollback(SBUF("OrbitChat: bad GRP memo"), 43);
        if (memos[6] != 0x7D)
            rollback(SBUF("OrbitChat: bad GRP memo"), 43);

        int64_t dlen = 0, hdr = 0;
        if (memos[7] <= 192) {
            dlen = memos[7];
            hdr = 8;
        } else if (memos[7] >= 193 && memos[7] <= 240 && ml >= 11) {
            dlen = 193 + (memos[7] - 193) * 256 + memos[8];
            hdr = 9;
        } else {
            rollback(SBUF("OrbitChat: bad GRP memo size"), 44);
        }
        if (dlen < 60 || dlen > 380 || ml != hdr + dlen + 1 || memos[ml - 1] != 0xE1)
            rollback(SBUF("OrbitChat: bad GRP memo size"), 44);

        accept(SBUF("OrbitChat: group catalog entry accepted"), 0);
    }

    rollback(SBUF("OrbitChat: unknown OP"), 4);
    return 0;
}
