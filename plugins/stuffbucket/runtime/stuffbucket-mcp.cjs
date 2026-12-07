#!/usr/bin/env node
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// node_modules/.pnpm/fuse.js@7.5.0/node_modules/fuse.js/dist/fuse.cjs
var require_fuse = __commonJS({
  "node_modules/.pnpm/fuse.js@7.5.0/node_modules/fuse.js/dist/fuse.cjs"(exports2, module2) {
    function isArray(value) {
      return !Array.isArray ? getTag(value) === "[object Array]" : Array.isArray(value);
    }
    function baseToString(value) {
      if (typeof value == "string") return value;
      if (typeof value === "bigint") return value.toString();
      const result = value + "";
      return result == "0" && 1 / value == -Infinity ? "-0" : result;
    }
    function toString(value) {
      return value == null ? "" : baseToString(value);
    }
    function isString(value) {
      return typeof value === "string";
    }
    function isNumber(value) {
      return typeof value === "number";
    }
    function isBoolean(value) {
      return value === true || value === false || isObjectLike(value) && getTag(value) == "[object Boolean]";
    }
    function isObject(value) {
      return typeof value === "object";
    }
    function isObjectLike(value) {
      return isObject(value) && value !== null;
    }
    function isDefined(value) {
      return value !== void 0 && value !== null;
    }
    function isBlank(value) {
      return !value.trim().length;
    }
    function getTag(value) {
      return value == null ? value === void 0 ? "[object Undefined]" : "[object Null]" : Object.prototype.toString.call(value);
    }
    var INCORRECT_INDEX_TYPE = "Incorrect 'index' type";
    var INVALID_DOC_INDEX = "Invalid doc index: must be a non-negative integer within the bounds of the docs array";
    var LOGICAL_SEARCH_INVALID_QUERY_FOR_KEY = (key) => `Invalid value for key ${key}`;
    var PATTERN_LENGTH_TOO_LARGE = (max) => `Pattern length exceeds max of ${max}.`;
    var MISSING_KEY_PROPERTY = (name) => `Missing ${name} property in key`;
    var INVALID_KEY_WEIGHT_VALUE = (key) => `Property 'weight' in key '${key}' must be a positive integer`;
    var FUSE_MATCH_TOKEN_SEARCH_UNSUPPORTED = "Fuse.match does not support useTokenSearch: token search requires corpus-level statistics (df, fieldCount) that a one-off string comparison does not have. Use new Fuse(...).search(...) instead.";
    var hasOwn = Object.prototype.hasOwnProperty;
    var KeyStore = class {
      constructor(keys) {
        this._keys = [];
        this._keyMap = {};
        let totalWeight = 0;
        keys.forEach((key) => {
          const obj = createKey(key);
          this._keys.push(obj);
          this._keyMap[obj.id] = obj;
          totalWeight += obj.weight;
        });
        this._keys.forEach((key) => {
          key.weight /= totalWeight;
        });
      }
      get(keyId) {
        return this._keyMap[keyId];
      }
      keys() {
        return this._keys;
      }
      toJSON() {
        return JSON.stringify(this._keys);
      }
    };
    function createKey(key) {
      let path2 = null;
      let id = null;
      let src = null;
      let weight = 1;
      let getFn = null;
      if (isString(key) || isArray(key)) {
        src = key;
        path2 = createKeyPath(key);
        id = createKeyId(key);
      } else {
        if (!hasOwn.call(key, "name")) throw new Error(MISSING_KEY_PROPERTY("name"));
        const name = key.name;
        src = name;
        if (hasOwn.call(key, "weight") && key.weight !== void 0) {
          weight = key.weight;
          if (weight <= 0) throw new Error(INVALID_KEY_WEIGHT_VALUE(createKeyId(name)));
        }
        path2 = createKeyPath(name);
        id = createKeyId(name);
        getFn = key.getFn ?? null;
      }
      return {
        path: path2,
        id,
        weight,
        src,
        getFn
      };
    }
    function createKeyPath(key) {
      return isArray(key) ? key : key.split(".");
    }
    function createKeyId(key) {
      return isArray(key) ? key.join(".") : key;
    }
    function get(obj, path2) {
      const list = [];
      let arr = false;
      const deepGet = (obj2, path3, index, arrayIndex) => {
        if (!isDefined(obj2)) return;
        if (!path3[index]) list.push(arrayIndex !== void 0 ? {
          v: obj2,
          i: arrayIndex
        } : obj2);
        else {
          const value = obj2[path3[index]];
          if (!isDefined(value)) return;
          if (index === path3.length - 1 && (isString(value) || isNumber(value) || isBoolean(value) || typeof value === "bigint")) list.push(arrayIndex !== void 0 ? {
            v: toString(value),
            i: arrayIndex
          } : toString(value));
          else if (isArray(value)) {
            arr = true;
            for (let i = 0, len = value.length; i < len; i += 1) deepGet(value[i], path3, index + 1, i);
          } else if (path3.length) deepGet(value, path3, index + 1, arrayIndex);
        }
      };
      deepGet(obj, isString(path2) ? path2.split(".") : path2, 0);
      return arr ? list : list[0];
    }
    var MatchOptions = {
      includeMatches: false,
      findAllMatches: false,
      minMatchCharLength: 1
    };
    var BasicOptions = {
      isCaseSensitive: false,
      ignoreDiacritics: false,
      includeScore: false,
      keys: [],
      shouldSort: true,
      sortFn: (a, b) => a.score === b.score ? a.idx < b.idx ? -1 : 1 : a.score < b.score ? -1 : 1
    };
    var FuzzyOptions = {
      location: 0,
      threshold: 0.6,
      distance: 100
    };
    var AdvancedOptions = {
      useExtendedSearch: false,
      useTokenSearch: false,
      tokenize: void 0,
      tokenMatch: "any",
      getFn: get,
      ignoreLocation: false,
      ignoreFieldNorm: false,
      fieldNormWeight: 1
    };
    var Config = Object.freeze({
      ...BasicOptions,
      ...MatchOptions,
      ...FuzzyOptions,
      ...AdvancedOptions
    });
    function isWordSeparator(code) {
      return code >= 9 && code <= 13 || code === 32 || code === 160;
    }
    function norm(weight = 1, mantissa = 3) {
      const cache = /* @__PURE__ */ new Map();
      const m = Math.pow(10, mantissa);
      return {
        get(value) {
          let numTokens = 0;
          let inWord = false;
          for (let i = 0; i < value.length; i++) if (!isWordSeparator(value.charCodeAt(i))) {
            if (!inWord) {
              numTokens++;
              inWord = true;
            }
          } else inWord = false;
          if (numTokens === 0) numTokens = 1;
          if (cache.has(numTokens)) return cache.get(numTokens);
          const n = Math.round(m / Math.pow(numTokens, 0.5 * weight)) / m;
          cache.set(numTokens, n);
          return n;
        },
        clear() {
          cache.clear();
        }
      };
    }
    var FuseIndex = class {
      constructor({ getFn = Config.getFn, fieldNormWeight = Config.fieldNormWeight } = {}) {
        this.norm = norm(fieldNormWeight, 3);
        this.getFn = getFn;
        this.isCreated = false;
        this.docs = [];
        this.keys = [];
        this._keysMap = {};
        this.setIndexRecords();
      }
      setSources(docs = []) {
        this.docs = docs;
      }
      setIndexRecords(records = []) {
        this.records = records;
      }
      setKeys(keys = []) {
        this.keys = keys;
        this._keysMap = {};
        keys.forEach((key, idx) => {
          this._keysMap[key.id] = idx;
        });
      }
      create() {
        if (this.isCreated || !this.docs.length) return;
        this.isCreated = true;
        const len = this.docs.length;
        this.records = new Array(len);
        let recordCount = 0;
        if (isString(this.docs[0])) for (let i = 0; i < len; i++) {
          const record = this._createStringRecord(this.docs[i], i);
          if (record) this.records[recordCount++] = record;
        }
        else for (let i = 0; i < len; i++) this.records[recordCount++] = this._createObjectRecord(this.docs[i], i);
        this.records.length = recordCount;
        this.norm.clear();
      }
      add(doc, docIndex) {
        if (!Number.isInteger(docIndex) || docIndex < 0) throw new Error(INVALID_DOC_INDEX);
        if (isString(doc)) {
          const record2 = this._createStringRecord(doc, docIndex);
          if (record2) this.records.push(record2);
          return record2;
        }
        const record = this._createObjectRecord(doc, docIndex);
        this.records.push(record);
        return record;
      }
      removeAt(idx) {
        if (!Number.isInteger(idx) || idx < 0) throw new Error(INVALID_DOC_INDEX);
        for (let i = 0, len = this.records.length; i < len; i += 1) if (this.records[i].i === idx) {
          this.records.splice(i, 1);
          break;
        }
        for (let i = 0, len = this.records.length; i < len; i += 1) if (this.records[i].i > idx) this.records[i].i -= 1;
      }
      removeAll(indices) {
        const toRemove = /* @__PURE__ */ new Set();
        for (const v of indices) if (Number.isInteger(v) && v >= 0) toRemove.add(v);
        if (toRemove.size === 0) return;
        this.records = this.records.filter((r) => !toRemove.has(r.i));
        const sorted = Array.from(toRemove).sort((a, b) => a - b);
        for (const record of this.records) {
          let lo = 0;
          let hi = sorted.length;
          while (lo < hi) {
            const mid = lo + hi >>> 1;
            if (sorted[mid] < record.i) lo = mid + 1;
            else hi = mid;
          }
          record.i -= lo;
        }
      }
      getValueForItemAtKeyId(item, keyId) {
        return item[this._keysMap[keyId]];
      }
      size() {
        return this.records.length;
      }
      _createStringRecord(doc, docIndex) {
        if (!isDefined(doc) || isBlank(doc)) return null;
        return {
          v: doc,
          i: docIndex,
          n: this.norm.get(doc)
        };
      }
      _createObjectRecord(doc, docIndex) {
        const record = {
          i: docIndex,
          $: {}
        };
        for (let keyIndex = 0, keyLen = this.keys.length; keyIndex < keyLen; keyIndex++) {
          const key = this.keys[keyIndex];
          const value = key.getFn ? key.getFn(doc) : this.getFn(doc, key.path);
          if (!isDefined(value)) continue;
          if (isArray(value)) {
            const subRecords = [];
            for (let i = 0, len = value.length; i < len; i += 1) {
              const item = value[i];
              if (!isDefined(item)) continue;
              if (isString(item)) {
                if (!isBlank(item)) {
                  const subRecord = {
                    v: item,
                    i,
                    n: this.norm.get(item)
                  };
                  subRecords.push(subRecord);
                }
              } else if (isDefined(item.v)) {
                const text = isString(item.v) ? item.v : toString(item.v);
                if (!isBlank(text)) {
                  const subRecord = {
                    v: text,
                    i: item.i,
                    n: this.norm.get(text)
                  };
                  subRecords.push(subRecord);
                }
              }
            }
            record.$[keyIndex] = subRecords;
          } else if (isString(value) && !isBlank(value)) {
            const subRecord = {
              v: value,
              n: this.norm.get(value)
            };
            record.$[keyIndex] = subRecord;
          }
        }
        return record;
      }
      toJSON() {
        return {
          keys: this.keys.map(({ getFn, ...key }) => key),
          records: this.records
        };
      }
    };
    function createIndex(keys, docs, { getFn = Config.getFn, fieldNormWeight = Config.fieldNormWeight } = {}) {
      const myIndex = new FuseIndex({
        getFn,
        fieldNormWeight
      });
      myIndex.setKeys(keys.map(createKey));
      myIndex.setSources(docs);
      myIndex.create();
      return myIndex;
    }
    function parseIndex(data, { getFn = Config.getFn, fieldNormWeight = Config.fieldNormWeight } = {}) {
      const { keys, records } = data;
      const myIndex = new FuseIndex({
        getFn,
        fieldNormWeight
      });
      myIndex.setKeys(keys);
      myIndex.setIndexRecords(records);
      return myIndex;
    }
    function convertMaskToIndices(matchmask = [], minMatchCharLength = Config.minMatchCharLength) {
      const indices = [];
      let start = -1;
      let end = -1;
      let i = 0;
      for (let len = matchmask.length; i < len; i += 1) {
        const match = matchmask[i];
        if (match && start === -1) start = i;
        else if (!match && start !== -1) {
          end = i - 1;
          if (end - start + 1 >= minMatchCharLength) indices.push([start, end]);
          start = -1;
        }
      }
      if (matchmask[i - 1] && i - start >= minMatchCharLength) indices.push([start, i - 1]);
      return indices;
    }
    function search(text, pattern, patternAlphabet, { location = Config.location, distance = Config.distance, threshold = Config.threshold, findAllMatches = Config.findAllMatches, minMatchCharLength = Config.minMatchCharLength, includeMatches = Config.includeMatches, ignoreLocation = Config.ignoreLocation } = {}) {
      if (pattern.length > 32) throw new Error(PATTERN_LENGTH_TOO_LARGE(32));
      const patternLen = pattern.length;
      const textLen = text.length;
      const expectedLocation = Math.max(0, Math.min(location, textLen));
      let currentThreshold = threshold;
      let bestLocation = expectedLocation;
      const calcScore = (errors, currentLocation) => {
        const accuracy = errors / patternLen;
        if (ignoreLocation) return accuracy;
        const proximity = Math.abs(expectedLocation - currentLocation);
        if (!distance) return proximity ? 1 : accuracy;
        return accuracy + proximity / distance;
      };
      const computeMatches = minMatchCharLength > 1 || includeMatches;
      const matchMask = computeMatches ? Array(textLen) : [];
      let index;
      while ((index = text.indexOf(pattern, bestLocation)) > -1) {
        const score = calcScore(0, index);
        currentThreshold = Math.min(score, currentThreshold);
        bestLocation = index + patternLen;
        if (computeMatches) {
          let i = 0;
          while (i < patternLen) {
            matchMask[index + i] = 1;
            i += 1;
          }
        }
      }
      bestLocation = -1;
      let lastBitArr = [];
      let finalScore = 1;
      let bestErrors = 0;
      let binMax = patternLen + textLen;
      const mask = 1 << patternLen - 1;
      for (let i = 0; i < patternLen; i += 1) {
        let binMin = 0;
        let binMid = binMax;
        while (binMin < binMid) {
          if (calcScore(i, expectedLocation + binMid) <= currentThreshold) binMin = binMid;
          else binMax = binMid;
          binMid = Math.floor((binMax - binMin) / 2 + binMin);
        }
        binMax = binMid;
        let start = Math.max(1, expectedLocation - binMid + 1);
        const finish = findAllMatches ? textLen : Math.min(expectedLocation + binMid, textLen) + patternLen;
        const bitArr = Array(finish + 2);
        bitArr[finish + 1] = (1 << i) - 1;
        for (let j = finish; j >= start; j -= 1) {
          const currentLocation = j - 1;
          const charMatch = patternAlphabet[text[currentLocation]];
          bitArr[j] = (bitArr[j + 1] << 1 | 1) & charMatch;
          if (i) bitArr[j] |= (lastBitArr[j + 1] | lastBitArr[j]) << 1 | 1 | lastBitArr[j + 1];
          if (bitArr[j] & mask) {
            finalScore = calcScore(i, currentLocation);
            if (finalScore <= currentThreshold) {
              currentThreshold = finalScore;
              bestLocation = currentLocation;
              bestErrors = i;
              if (bestLocation <= expectedLocation) break;
              start = Math.max(1, 2 * expectedLocation - bestLocation);
            }
          }
        }
        if (calcScore(i + 1, expectedLocation) > currentThreshold) break;
        lastBitArr = bitArr;
      }
      if (computeMatches && bestLocation >= 0) {
        const matchEnd = Math.min(textLen - 1, bestLocation + patternLen - 1 + bestErrors);
        for (let k = bestLocation; k <= matchEnd; k += 1) if (patternAlphabet[text[k]]) matchMask[k] = 1;
      }
      const result = {
        isMatch: bestLocation >= 0,
        score: Math.max(1e-3, finalScore)
      };
      if (computeMatches) {
        const indices = convertMaskToIndices(matchMask, minMatchCharLength);
        if (!indices.length) result.isMatch = false;
        else if (includeMatches) result.indices = indices;
      }
      return result;
    }
    function createPatternAlphabet(pattern) {
      const mask = {};
      for (let i = 0, len = pattern.length; i < len; i += 1) {
        const char = pattern.charAt(i);
        mask[char] = (mask[char] || 0) | 1 << len - i - 1;
      }
      return mask;
    }
    function mergeIndices(indices) {
      if (indices.length <= 1) return indices;
      indices.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const merged = [indices[0]];
      for (let i = 1, len = indices.length; i < len; i += 1) {
        const last = merged[merged.length - 1];
        const curr = indices[i];
        if (curr[0] <= last[1] + 1) last[1] = Math.max(last[1], curr[1]);
        else merged.push(curr);
      }
      return merged;
    }
    var NON_DECOMPOSABLE_MAP = {
      "\u0142": "l",
      "\u0141": "L",
      "\u0111": "d",
      "\u0110": "D",
      "\xF8": "o",
      "\xD8": "O",
      "\u0127": "h",
      "\u0126": "H",
      "\u0167": "t",
      "\u0166": "T",
      "\u0131": "i",
      "\xDF": "ss"
    };
    var NON_DECOMPOSABLE_RE = new RegExp("[" + Object.keys(NON_DECOMPOSABLE_MAP).join("") + "]", "g");
    var stripDiacritics = typeof String.prototype.normalize === "function" ? (str) => str.normalize("NFD").replace(/[\u0300-\u036F\u0483-\u0489\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED\u0711\u0730-\u074A\u07A6-\u07B0\u07EB-\u07F3\u07FD\u0816-\u0819\u081B-\u0823\u0825-\u0827\u0829-\u082D\u0859-\u085B\u08D3-\u08E1\u08E3-\u0903\u093A-\u093C\u093E-\u094F\u0951-\u0957\u0962\u0963\u0981-\u0983\u09BC\u09BE-\u09C4\u09C7\u09C8\u09CB-\u09CD\u09D7\u09E2\u09E3\u09FE\u0A01-\u0A03\u0A3C\u0A3E-\u0A42\u0A47\u0A48\u0A4B-\u0A4D\u0A51\u0A70\u0A71\u0A75\u0A81-\u0A83\u0ABC\u0ABE-\u0AC5\u0AC7-\u0AC9\u0ACB-\u0ACD\u0AE2\u0AE3\u0AFA-\u0AFF\u0B01-\u0B03\u0B3C\u0B3E-\u0B44\u0B47\u0B48\u0B4B-\u0B4D\u0B56\u0B57\u0B62\u0B63\u0B82\u0BBE-\u0BC2\u0BC6-\u0BC8\u0BCA-\u0BCD\u0BD7\u0C00-\u0C04\u0C3E-\u0C44\u0C46-\u0C48\u0C4A-\u0C4D\u0C55\u0C56\u0C62\u0C63\u0C81-\u0C83\u0CBC\u0CBE-\u0CC4\u0CC6-\u0CC8\u0CCA-\u0CCD\u0CD5\u0CD6\u0CE2\u0CE3\u0D00-\u0D03\u0D3B\u0D3C\u0D3E-\u0D44\u0D46-\u0D48\u0D4A-\u0D4D\u0D57\u0D62\u0D63\u0D82\u0D83\u0DCA\u0DCF-\u0DD4\u0DD6\u0DD8-\u0DDF\u0DF2\u0DF3\u0E31\u0E34-\u0E3A\u0E47-\u0E4E\u0EB1\u0EB4-\u0EB9\u0EBB\u0EBC\u0EC8-\u0ECD\u0F18\u0F19\u0F35\u0F37\u0F39\u0F3E\u0F3F\u0F71-\u0F84\u0F86\u0F87\u0F8D-\u0F97\u0F99-\u0FBC\u0FC6\u102B-\u103E\u1056-\u1059\u105E-\u1060\u1062-\u1064\u1067-\u106D\u1071-\u1074\u1082-\u108D\u108F\u109A-\u109D\u135D-\u135F\u1712-\u1714\u1732-\u1734\u1752\u1753\u1772\u1773\u17B4-\u17D3\u17DD\u180B-\u180D\u1885\u1886\u18A9\u1920-\u192B\u1930-\u193B\u1A17-\u1A1B\u1A55-\u1A5E\u1A60-\u1A7C\u1A7F\u1AB0-\u1ABE\u1B00-\u1B04\u1B34-\u1B44\u1B6B-\u1B73\u1B80-\u1B82\u1BA1-\u1BAD\u1BE6-\u1BF3\u1C24-\u1C37\u1CD0-\u1CD2\u1CD4-\u1CE8\u1CED\u1CF2-\u1CF4\u1CF7-\u1CF9\u1DC0-\u1DF9\u1DFB-\u1DFF\u20D0-\u20F0\u2CEF-\u2CF1\u2D7F\u2DE0-\u2DFF\u302A-\u302F\u3099\u309A\uA66F-\uA672\uA674-\uA67D\uA69E\uA69F\uA6F0\uA6F1\uA802\uA806\uA80B\uA823-\uA827\uA880\uA881\uA8B4-\uA8C5\uA8E0-\uA8F1\uA8FF\uA926-\uA92D\uA947-\uA953\uA980-\uA983\uA9B3-\uA9C0\uA9E5\uAA29-\uAA36\uAA43\uAA4C\uAA4D\uAA7B-\uAA7D\uAAB0\uAAB2-\uAAB4\uAAB7\uAAB8\uAABE\uAABF\uAAC1\uAAEB-\uAAEF\uAAF5\uAAF6\uABE3-\uABEA\uABEC\uABED\uFB1E\uFE00-\uFE0F\uFE20-\uFE2F]/g, "").replace(NON_DECOMPOSABLE_RE, (ch) => NON_DECOMPOSABLE_MAP[ch]) : (str) => str;
    var BitapSearch = class {
      constructor(pattern, { location = Config.location, threshold = Config.threshold, distance = Config.distance, includeMatches = Config.includeMatches, findAllMatches = Config.findAllMatches, minMatchCharLength = Config.minMatchCharLength, isCaseSensitive = Config.isCaseSensitive, ignoreDiacritics = Config.ignoreDiacritics, ignoreLocation = Config.ignoreLocation } = {}) {
        this.options = {
          location,
          threshold,
          distance,
          includeMatches,
          findAllMatches,
          minMatchCharLength,
          isCaseSensitive,
          ignoreDiacritics,
          ignoreLocation
        };
        pattern = isCaseSensitive ? pattern : pattern.toLowerCase();
        pattern = ignoreDiacritics ? stripDiacritics(pattern) : pattern;
        this.pattern = pattern;
        this.chunks = [];
        if (!this.pattern.length) return;
        const addChunk = (pattern2, startIndex) => {
          this.chunks.push({
            pattern: pattern2,
            alphabet: createPatternAlphabet(pattern2),
            startIndex
          });
        };
        const len = this.pattern.length;
        if (len > 32) {
          let i = 0;
          const remainder = len % 32;
          const end = len - remainder;
          while (i < end) {
            addChunk(this.pattern.substr(i, 32), i);
            i += 32;
          }
          if (remainder) {
            const startIndex = len - 32;
            addChunk(this.pattern.substr(startIndex), startIndex);
          }
        } else addChunk(this.pattern, 0);
      }
      searchIn(text) {
        const { isCaseSensitive, ignoreDiacritics, includeMatches } = this.options;
        text = isCaseSensitive ? text : text.toLowerCase();
        text = ignoreDiacritics ? stripDiacritics(text) : text;
        if (this.pattern === text) {
          if (text.length < this.options.minMatchCharLength) return {
            isMatch: false,
            score: 1
          };
          const result2 = {
            isMatch: true,
            score: 0
          };
          if (includeMatches) result2.indices = [[0, text.length - 1]];
          return result2;
        }
        const { location, distance, threshold, findAllMatches, minMatchCharLength, ignoreLocation } = this.options;
        const allIndices = [];
        let totalScore = 0;
        let hasMatches = false;
        this.chunks.forEach(({ pattern, alphabet, startIndex }) => {
          const { isMatch, score, indices } = search(text, pattern, alphabet, {
            location: location + startIndex,
            distance,
            threshold,
            findAllMatches,
            minMatchCharLength,
            includeMatches,
            ignoreLocation
          });
          if (isMatch) hasMatches = true;
          totalScore += score;
          if (isMatch && indices) allIndices.push(...indices);
        });
        const result = {
          isMatch: hasMatches,
          score: hasMatches ? totalScore / this.chunks.length : 1
        };
        if (hasMatches && includeMatches) result.indices = mergeIndices(allIndices);
        return result;
      }
    };
    var MULTI_MATCH_TYPES = /* @__PURE__ */ new Set(["fuzzy", "include"]);
    function isInverse(type) {
      return type.startsWith("inverse");
    }
    var matchers = [
      {
        type: "exact",
        multiRegex: /^="(.*)"$/,
        singleRegex: /^=(.*)$/,
        create: (pattern) => ({
          type: "exact",
          search(text) {
            const isMatch = text === pattern;
            return {
              isMatch,
              score: isMatch ? 0 : 1,
              indices: [0, pattern.length - 1]
            };
          }
        })
      },
      {
        type: "include",
        multiRegex: /^'"(.*)"$/,
        singleRegex: /^'(.*)$/,
        create: (pattern) => ({
          type: "include",
          search(text) {
            let location = 0;
            let index;
            const indices = [];
            const patternLen = pattern.length;
            while ((index = text.indexOf(pattern, location)) > -1) {
              location = index + patternLen;
              indices.push([index, location - 1]);
            }
            const isMatch = !!indices.length;
            return {
              isMatch,
              score: isMatch ? 0 : 1,
              indices
            };
          }
        })
      },
      {
        type: "prefix-exact",
        multiRegex: /^\^"(.*)"$/,
        singleRegex: /^\^(.*)$/,
        create: (pattern) => ({
          type: "prefix-exact",
          search(text) {
            const isMatch = text.startsWith(pattern);
            return {
              isMatch,
              score: isMatch ? 0 : 1,
              indices: [0, pattern.length - 1]
            };
          }
        })
      },
      {
        type: "inverse-prefix-exact",
        multiRegex: /^!\^"(.*)"$/,
        singleRegex: /^!\^(.*)$/,
        create: (pattern) => ({
          type: "inverse-prefix-exact",
          search(text) {
            const isMatch = !text.startsWith(pattern);
            return {
              isMatch,
              score: isMatch ? 0 : 1,
              indices: [0, text.length - 1]
            };
          }
        })
      },
      {
        type: "inverse-suffix-exact",
        multiRegex: /^!"(.*)"\$$/,
        singleRegex: /^!(.*)\$$/,
        create: (pattern) => ({
          type: "inverse-suffix-exact",
          search(text) {
            const isMatch = !text.endsWith(pattern);
            return {
              isMatch,
              score: isMatch ? 0 : 1,
              indices: [0, text.length - 1]
            };
          }
        })
      },
      {
        type: "suffix-exact",
        multiRegex: /^"(.*)"\$$/,
        singleRegex: /^(.*)\$$/,
        create: (pattern) => ({
          type: "suffix-exact",
          search(text) {
            const isMatch = text.endsWith(pattern);
            return {
              isMatch,
              score: isMatch ? 0 : 1,
              indices: [text.length - pattern.length, text.length - 1]
            };
          }
        })
      },
      {
        type: "inverse-exact",
        multiRegex: /^!"(.*)"$/,
        singleRegex: /^!(.*)$/,
        create: (pattern) => ({
          type: "inverse-exact",
          search(text) {
            const isMatch = text.indexOf(pattern) === -1;
            return {
              isMatch,
              score: isMatch ? 0 : 1,
              indices: [0, text.length - 1]
            };
          }
        })
      },
      {
        type: "fuzzy",
        multiRegex: /^"(.*)"$/,
        singleRegex: /^(.*)$/,
        create: (pattern, options = {}) => {
          const bitap = new BitapSearch(pattern, {
            location: options.location ?? Config.location,
            threshold: options.threshold ?? Config.threshold,
            distance: options.distance ?? Config.distance,
            includeMatches: options.includeMatches ?? Config.includeMatches,
            findAllMatches: options.findAllMatches ?? Config.findAllMatches,
            minMatchCharLength: options.minMatchCharLength ?? Config.minMatchCharLength,
            isCaseSensitive: options.isCaseSensitive ?? Config.isCaseSensitive,
            ignoreDiacritics: options.ignoreDiacritics ?? Config.ignoreDiacritics,
            ignoreLocation: options.ignoreLocation ?? Config.ignoreLocation
          });
          return {
            type: "fuzzy",
            search(text) {
              return bitap.searchIn(text);
            }
          };
        }
      }
    ];
    var matchersLen = matchers.length;
    var ESCAPED_PIPE = "\0";
    var OR_TOKEN = "|";
    function tokenize(pattern) {
      const tokens = [];
      const len = pattern.length;
      let i = 0;
      while (i < len) {
        while (i < len && pattern[i] === " ") i++;
        if (i >= len) break;
        let j = i;
        while (j < len && pattern[j] !== " " && pattern[j] !== '"') j++;
        if (j < len && pattern[j] === '"') {
          j++;
          while (j < len) {
            if (pattern[j] === '"') {
              const next = j + 1;
              if (next >= len || pattern[next] === " ") {
                j++;
                break;
              }
              if (pattern[next] === "$" && (next + 1 >= len || pattern[next + 1] === " ")) {
                j += 2;
                break;
              }
            }
            j++;
          }
          tokens.push(pattern.substring(i, j));
          i = j;
        } else {
          while (j < len && pattern[j] !== " ") j++;
          tokens.push(pattern.substring(i, j));
          i = j;
        }
      }
      return tokens;
    }
    function getMatch(pattern, exp) {
      const matches = pattern.match(exp);
      return matches ? matches[1] : null;
    }
    function parseQuery(pattern, options = {}) {
      return pattern.replace(/\\\|/g, ESCAPED_PIPE).split(OR_TOKEN).map((item) => {
        const query = tokenize(item.replace(/\u0000/g, "|").trim()).filter((item2) => item2 && !!item2.trim());
        const results = [];
        for (let i = 0, len = query.length; i < len; i += 1) {
          const queryItem = query[i];
          let found = false;
          let idx = -1;
          while (!found && ++idx < matchersLen) {
            const def = matchers[idx];
            const token = getMatch(queryItem, def.multiRegex);
            if (token) {
              results.push(def.create(token, options));
              found = true;
            }
          }
          if (found) continue;
          idx = -1;
          while (++idx < matchersLen) {
            const def = matchers[idx];
            const token = getMatch(queryItem, def.singleRegex);
            if (token) {
              results.push(def.create(token, options));
              break;
            }
          }
        }
        return results;
      });
    }
    var ExtendedSearch = class {
      constructor(pattern, { isCaseSensitive = Config.isCaseSensitive, ignoreDiacritics = Config.ignoreDiacritics, includeMatches = Config.includeMatches, minMatchCharLength = Config.minMatchCharLength, ignoreLocation = Config.ignoreLocation, findAllMatches = Config.findAllMatches, location = Config.location, threshold = Config.threshold, distance = Config.distance } = {}) {
        this.query = null;
        this.options = {
          isCaseSensitive,
          ignoreDiacritics,
          includeMatches,
          minMatchCharLength,
          findAllMatches,
          ignoreLocation,
          location,
          threshold,
          distance
        };
        pattern = isCaseSensitive ? pattern : pattern.toLowerCase();
        pattern = ignoreDiacritics ? stripDiacritics(pattern) : pattern;
        this.pattern = pattern;
        this.query = parseQuery(this.pattern, this.options);
      }
      static condition(_, options) {
        return options.useExtendedSearch;
      }
      searchIn(text) {
        const query = this.query;
        if (!query) return {
          isMatch: false,
          score: 1
        };
        const { includeMatches, isCaseSensitive, ignoreDiacritics } = this.options;
        text = isCaseSensitive ? text : text.toLowerCase();
        text = ignoreDiacritics ? stripDiacritics(text) : text;
        let numMatches = 0;
        const allIndices = [];
        let totalScore = 0;
        let hasInverse = false;
        for (let i = 0, qLen = query.length; i < qLen; i += 1) {
          const searchers = query[i];
          allIndices.length = 0;
          numMatches = 0;
          hasInverse = false;
          for (let j = 0, pLen = searchers.length; j < pLen; j += 1) {
            const matcher = searchers[j];
            const { isMatch, indices, score } = matcher.search(text);
            if (isMatch) {
              numMatches += 1;
              totalScore += score;
              if (isInverse(matcher.type)) hasInverse = true;
              if (includeMatches) if (MULTI_MATCH_TYPES.has(matcher.type)) allIndices.push(...indices);
              else allIndices.push(indices);
            } else {
              totalScore = 0;
              numMatches = 0;
              allIndices.length = 0;
              hasInverse = false;
              break;
            }
          }
          if (numMatches) {
            const result = {
              isMatch: true,
              score: totalScore / numMatches
            };
            if (hasInverse) result.hasInverse = true;
            if (includeMatches) result.indices = mergeIndices(allIndices);
            return result;
          }
        }
        return {
          isMatch: false,
          score: 1
        };
      }
    };
    var registeredSearchers = [];
    function register(...args) {
      registeredSearchers.push(...args);
    }
    function createSearcher(pattern, options) {
      for (let i = 0, len = registeredSearchers.length; i < len; i += 1) {
        const searcherClass = registeredSearchers[i];
        if (searcherClass.condition(pattern, options)) return new searcherClass(pattern, options);
      }
      return new BitapSearch(pattern, options);
    }
    var LogicalOperator = {
      AND: "$and",
      OR: "$or"
    };
    var KeyType = {
      PATH: "$path",
      PATTERN: "$val"
    };
    var isExpression = (query) => !!(query[LogicalOperator.AND] || query[LogicalOperator.OR]);
    var isPath = (query) => !!query[KeyType.PATH];
    var isLeaf = (query) => !isArray(query) && isObject(query) && !isExpression(query);
    var convertToExplicit = (query) => ({ [LogicalOperator.AND]: Object.keys(query).map((key) => ({ [key]: query[key] })) });
    function parse(query, options, { auto = true } = {}) {
      const next = (query2) => {
        if (isString(query2)) {
          const obj = {
            keyId: null,
            pattern: query2
          };
          if (auto) obj.searcher = createSearcher(query2, options);
          return obj;
        }
        const keys = Object.keys(query2);
        const isQueryPath = isPath(query2);
        if (!isQueryPath && keys.length > 1 && !isExpression(query2)) return next(convertToExplicit(query2));
        if (isLeaf(query2)) {
          const key = isQueryPath ? query2[KeyType.PATH] : keys[0];
          const pattern = isQueryPath ? query2[KeyType.PATTERN] : query2[key];
          if (!isString(pattern)) throw new Error(LOGICAL_SEARCH_INVALID_QUERY_FOR_KEY(key));
          const obj = {
            keyId: createKeyId(key),
            pattern
          };
          if (auto) obj.searcher = createSearcher(pattern, options);
          return obj;
        }
        const node = {
          children: [],
          operator: keys[0]
        };
        keys.forEach((key) => {
          const value = query2[key];
          if (isArray(value)) value.forEach((item) => {
            node.children.push(next(item));
          });
        });
        return node;
      };
      if (!isExpression(query)) query = convertToExplicit(query);
      return next(query);
    }
    function computeScoreSingle(matches, { ignoreFieldNorm = Config.ignoreFieldNorm }) {
      let totalScore = 1;
      matches.forEach(({ key, norm: norm2, score }) => {
        const weight = key ? key.weight : null;
        totalScore *= Math.pow(score === 0 && weight ? Number.EPSILON : score, (weight || 1) * (ignoreFieldNorm ? 1 : norm2));
      });
      return totalScore;
    }
    function computeScore(results, { ignoreFieldNorm = Config.ignoreFieldNorm }) {
      results.forEach((result) => {
        result.score = computeScoreSingle(result.matches, { ignoreFieldNorm });
      });
    }
    var MaxHeap = class {
      constructor(limit, comparator) {
        this.limit = limit;
        this.heap = [];
        this.comparator = comparator;
      }
      get size() {
        return this.heap.length;
      }
      insert(item) {
        if (this.size < this.limit) {
          this.heap.push(item);
          this._bubbleUp(this.size - 1);
        } else if (this.comparator(item, this.heap[0]) < 0) {
          this.heap[0] = item;
          this._sinkDown(0);
        }
      }
      extractSorted() {
        return this.heap.sort(this.comparator);
      }
      _bubbleUp(i) {
        const heap = this.heap;
        while (i > 0) {
          const parent = i - 1 >> 1;
          if (this.comparator(heap[i], heap[parent]) <= 0) break;
          const tmp = heap[i];
          heap[i] = heap[parent];
          heap[parent] = tmp;
          i = parent;
        }
      }
      _sinkDown(i) {
        const heap = this.heap;
        const len = heap.length;
        let largest = i;
        do {
          i = largest;
          const left = 2 * i + 1;
          const right = 2 * i + 2;
          if (left < len && this.comparator(heap[left], heap[largest]) > 0) largest = left;
          if (right < len && this.comparator(heap[right], heap[largest]) > 0) largest = right;
          if (largest !== i) {
            const tmp = heap[i];
            heap[i] = heap[largest];
            heap[largest] = tmp;
          }
        } while (largest !== i);
      }
    };
    function formatMatches(result) {
      const matches = [];
      result.matches.forEach((match) => {
        if (!isDefined(match.indices) || !match.indices.length) return;
        const obj = {
          indices: match.indices,
          value: match.value
        };
        if (match.key) obj.key = match.key.id;
        if (match.idx > -1) obj.refIndex = match.idx;
        matches.push(obj);
      });
      return matches;
    }
    function format(results, docs, { includeMatches = Config.includeMatches, includeScore = Config.includeScore } = {}) {
      return results.map((result) => {
        const { idx } = result;
        const data = {
          item: docs[idx],
          refIndex: idx
        };
        if (includeMatches) data.matches = formatMatches(result);
        if (includeScore) data.score = result.score;
        return data;
      });
    }
    var DEFAULT_TOKEN = /[\p{L}\p{M}\p{N}_]+/gu;
    var warned = /* @__PURE__ */ new WeakSet();
    function warnNonGlobal(regex) {
      if (!warned.has(regex)) {
        warned.add(regex);
        console.warn(`[Fuse] tokenize regex ${regex} lacks the global flag; only the first match per text will be returned. Add the 'g' flag.`);
      }
    }
    function resolveTokenize(tokenize2) {
      if (typeof tokenize2 === "function") {
        let validated = false;
        return (text) => {
          const result = tokenize2(text);
          if (!validated) {
            validated = true;
            if (!Array.isArray(result) || result.some((t) => typeof t !== "string")) throw new Error(`[Fuse] tokenize function must return string[]; received ${Array.isArray(result) ? "array containing non-strings" : typeof result}.`);
          }
          return result;
        };
      }
      if (tokenize2 instanceof RegExp) {
        if (!tokenize2.global) warnNonGlobal(tokenize2);
        return (text) => text.match(tokenize2) || [];
      }
      return (text) => text.match(DEFAULT_TOKEN) || [];
    }
    function createAnalyzer({ isCaseSensitive = false, ignoreDiacritics = false, tokenize: tokenize2 } = {}) {
      const tokenizeFn = resolveTokenize(tokenize2);
      return { tokenize(text) {
        if (!isCaseSensitive) text = text.toLowerCase();
        if (ignoreDiacritics) text = stripDiacritics(text);
        return tokenizeFn(text);
      } };
    }
    var TokenSearch = class {
      static condition(_, options) {
        return options.useTokenSearch;
      }
      constructor(pattern, options) {
        this.options = options;
        this.analyzer = createAnalyzer({
          isCaseSensitive: options.isCaseSensitive,
          ignoreDiacritics: options.ignoreDiacritics,
          tokenize: options.tokenize
        });
        const queryTerms = this.analyzer.tokenize(pattern);
        const { df, fieldCount } = options._invertedIndex;
        this.termSearchers = [];
        this.idfWeights = [];
        for (const term of queryTerms) {
          this.termSearchers.push(new BitapSearch(term, {
            location: options.location,
            threshold: options.threshold,
            distance: options.distance,
            includeMatches: options.includeMatches,
            findAllMatches: options.findAllMatches,
            minMatchCharLength: options.minMatchCharLength,
            isCaseSensitive: options.isCaseSensitive,
            ignoreDiacritics: options.ignoreDiacritics,
            ignoreLocation: true
          }));
          const docFreq = df.get(term) || 0;
          const idf = Math.log(1 + (fieldCount - docFreq + 0.5) / (docFreq + 0.5));
          this.idfWeights.push(idf);
        }
        this.combineAll = options.tokenMatch === "all";
        this.numTerms = this.termSearchers.length;
        this.useMask = this.numTerms <= 31;
      }
      searchIn(text) {
        if (!this.termSearchers.length) return {
          isMatch: false,
          score: 1
        };
        const allIndices = [];
        let weightedScore = 0;
        let maxPossibleScore = 0;
        let matchedCount = 0;
        let matchedMask = 0;
        const matchedTerms = this.combineAll && !this.useMask ? /* @__PURE__ */ new Set() : null;
        for (let i = 0; i < this.termSearchers.length; i++) {
          const result = this.termSearchers[i].searchIn(text);
          const idf = this.idfWeights[i];
          maxPossibleScore += idf;
          if (result.isMatch) {
            matchedCount++;
            weightedScore += idf * (1 - result.score);
            if (result.indices) allIndices.push(...result.indices);
            if (this.combineAll) if (this.useMask) matchedMask |= 1 << i;
            else matchedTerms.add(i);
          }
        }
        if (matchedCount === 0) return {
          isMatch: false,
          score: 1
        };
        const normalized = maxPossibleScore > 0 ? 1 - weightedScore / maxPossibleScore : 0;
        const searchResult = {
          isMatch: true,
          score: Math.max(1e-3, normalized)
        };
        if (this.options.includeMatches && allIndices.length) searchResult.indices = mergeIndices(allIndices);
        if (this.combineAll) {
          if (this.useMask) searchResult.matchedMask = matchedMask;
          else searchResult.matchedTerms = matchedTerms;
          searchResult.termCount = this.numTerms;
        }
        return searchResult;
      }
    };
    function addField(index, text, docIdx, analyzer) {
      const tokens = analyzer.tokenize(text);
      if (!tokens.length) return;
      index.fieldCount++;
      index.docFieldCount.set(docIdx, (index.docFieldCount.get(docIdx) || 0) + 1);
      const distinctTerms = new Set(tokens);
      let perDocTerms = index.docTermFieldHits.get(docIdx);
      if (!perDocTerms) {
        perDocTerms = /* @__PURE__ */ new Map();
        index.docTermFieldHits.set(docIdx, perDocTerms);
      }
      for (const term of distinctTerms) {
        perDocTerms.set(term, (perDocTerms.get(term) || 0) + 1);
        index.df.set(term, (index.df.get(term) || 0) + 1);
      }
    }
    function ingestRecord(index, record, keyCount, analyzer) {
      const { i: docIdx, v, $: fields } = record;
      if (v !== void 0) {
        addField(index, v, docIdx, analyzer);
        return;
      }
      if (!fields) return;
      for (let keyIdx = 0; keyIdx < keyCount; keyIdx++) {
        const value = fields[keyIdx];
        if (!value) continue;
        if (Array.isArray(value)) for (const sub of value) addField(index, sub.v, docIdx, analyzer);
        else addField(index, value.v, docIdx, analyzer);
      }
    }
    function buildInvertedIndex(records, keyCount, analyzer) {
      const index = {
        fieldCount: 0,
        df: /* @__PURE__ */ new Map(),
        docFieldCount: /* @__PURE__ */ new Map(),
        docTermFieldHits: /* @__PURE__ */ new Map()
      };
      for (const record of records) ingestRecord(index, record, keyCount, analyzer);
      return index;
    }
    function addToInvertedIndex(index, record, keyCount, analyzer) {
      ingestRecord(index, record, keyCount, analyzer);
    }
    function removeFromInvertedIndex(index, docIdx) {
      const fieldCount = index.docFieldCount.get(docIdx);
      if (fieldCount === void 0) return;
      index.fieldCount -= fieldCount;
      index.docFieldCount.delete(docIdx);
      const perDocTerms = index.docTermFieldHits.get(docIdx);
      if (!perDocTerms) return;
      for (const [term, hits] of perDocTerms) {
        const next = (index.df.get(term) || 0) - hits;
        if (next <= 0) index.df.delete(term);
        else index.df.set(term, next);
      }
      index.docTermFieldHits.delete(docIdx);
    }
    function removeAndShiftInvertedIndex(index, removedIndices) {
      if (removedIndices.length === 0) return;
      const sorted = Array.from(new Set(removedIndices)).sort((a, b) => a - b);
      for (const idx of sorted) removeFromInvertedIndex(index, idx);
      const shift = (oldIdx) => {
        let lo = 0;
        let hi = sorted.length;
        while (lo < hi) {
          const mid = lo + hi >>> 1;
          if (sorted[mid] < oldIdx) lo = mid + 1;
          else hi = mid;
        }
        return oldIdx - lo;
      };
      const firstRemoved = sorted[0];
      const shiftedDocFieldCount = /* @__PURE__ */ new Map();
      for (const [oldKey, count] of index.docFieldCount) shiftedDocFieldCount.set(oldKey > firstRemoved ? shift(oldKey) : oldKey, count);
      index.docFieldCount = shiftedDocFieldCount;
      const shiftedDocTermFieldHits = /* @__PURE__ */ new Map();
      for (const [oldKey, terms] of index.docTermFieldHits) shiftedDocTermFieldHits.set(oldKey > firstRemoved ? shift(oldKey) : oldKey, terms);
      index.docTermFieldHits = shiftedDocTermFieldHits;
    }
    var Fuse2 = class {
      constructor(docs, options, index) {
        this.options = {
          ...Config,
          ...options
        };
        if (this.options.useExtendedSearch && false) ;
        if (this.options.useTokenSearch && false) ;
        this._keyStore = new KeyStore(this.options.keys);
        this._docs = docs;
        this._myIndex = null;
        this._invertedIndex = null;
        this.setCollection(docs, index);
        this._lastQuery = null;
        this._lastSearcher = null;
      }
      _getSearcher(query) {
        if (this._lastQuery === query) return this._lastSearcher;
        const searcher2 = createSearcher(query, this._invertedIndex ? {
          ...this.options,
          _invertedIndex: this._invertedIndex
        } : this.options);
        this._lastQuery = query;
        this._lastSearcher = searcher2;
        return searcher2;
      }
      setCollection(docs, index) {
        this._docs = docs;
        if (index && !(index instanceof FuseIndex)) throw new Error(INCORRECT_INDEX_TYPE);
        this._myIndex = index || createIndex(this.options.keys, this._docs, {
          getFn: this.options.getFn,
          fieldNormWeight: this.options.fieldNormWeight
        });
        if (this.options.useTokenSearch) {
          const analyzer = createAnalyzer({
            isCaseSensitive: this.options.isCaseSensitive,
            ignoreDiacritics: this.options.ignoreDiacritics,
            tokenize: this.options.tokenize
          });
          this._invertedIndex = buildInvertedIndex(this._myIndex.records, this._myIndex.keys.length, analyzer);
        }
        this._invalidateSearcherCache();
      }
      add(doc) {
        if (!isDefined(doc)) return;
        this._docs.push(doc);
        const record = this._myIndex.add(doc, this._docs.length - 1);
        if (this._invertedIndex && record) {
          const analyzer = createAnalyzer({
            isCaseSensitive: this.options.isCaseSensitive,
            ignoreDiacritics: this.options.ignoreDiacritics,
            tokenize: this.options.tokenize
          });
          addToInvertedIndex(this._invertedIndex, record, this._myIndex.keys.length, analyzer);
        }
        this._invalidateSearcherCache();
      }
      remove(predicate = () => false) {
        const results = [];
        const indicesToRemove = [];
        for (let i = 0, len = this._docs.length; i < len; i += 1) if (predicate(this._docs[i], i)) {
          results.push(this._docs[i]);
          indicesToRemove.push(i);
        }
        if (indicesToRemove.length) {
          if (this._invertedIndex) removeAndShiftInvertedIndex(this._invertedIndex, indicesToRemove);
          const toRemove = new Set(indicesToRemove);
          this._docs = this._docs.filter((_, i) => !toRemove.has(i));
          this._myIndex.removeAll(indicesToRemove);
          this._invalidateSearcherCache();
        }
        return results;
      }
      removeAt(idx) {
        if (!Number.isInteger(idx) || idx < 0 || idx >= this._docs.length) throw new Error(INVALID_DOC_INDEX);
        if (this._invertedIndex) removeAndShiftInvertedIndex(this._invertedIndex, [idx]);
        const doc = this._docs.splice(idx, 1)[0];
        this._myIndex.removeAt(idx);
        this._invalidateSearcherCache();
        return doc;
      }
      _invalidateSearcherCache() {
        this._lastQuery = null;
        this._lastSearcher = null;
      }
      getIndex() {
        return this._myIndex;
      }
      _normalizedKeys() {
        return this._myIndex.keys.map((key) => this._keyStore.get(key.id) || key);
      }
      search(query, options) {
        const { limit = -1 } = options || {};
        const { includeMatches, includeScore, shouldSort, sortFn, ignoreFieldNorm } = this.options;
        if (isString(query) && !query.trim()) {
          let docs = this._docs.map((item, idx) => ({
            item,
            refIndex: idx
          }));
          if (isNumber(limit) && limit > -1) docs = docs.slice(0, limit);
          return docs;
        }
        const useHeap = shouldSort && isNumber(limit) && limit > 0 && isString(query);
        const comparator = sortFn;
        const stable = (a, b) => comparator(a, b) || a.idx - b.idx;
        let results;
        if (useHeap) {
          const heap = new MaxHeap(limit, stable);
          if (isString(this._docs[0])) this._searchStringList(query, {
            heap,
            ignoreFieldNorm
          });
          else this._searchObjectList(query, {
            heap,
            ignoreFieldNorm
          });
          results = heap.extractSorted();
        } else {
          results = isString(query) ? isString(this._docs[0]) ? this._searchStringList(query) : this._searchObjectList(query) : this._searchLogical(query);
          computeScore(results, { ignoreFieldNorm });
          if (shouldSort) results.sort(isString(query) ? stable : comparator);
          if (isNumber(limit) && limit > -1) results = results.slice(0, limit);
        }
        return format(results, this._docs, {
          includeMatches,
          includeScore
        });
      }
      _searchStringList(query, { heap, ignoreFieldNorm } = {}) {
        const searcher2 = this._getSearcher(query);
        const requireAllTokens = this.options.useTokenSearch && this.options.tokenMatch === "all";
        const { records } = this._myIndex;
        const results = heap ? null : [];
        records.forEach(({ v: text, i: idx, n: norm2 }) => {
          if (!isDefined(text)) return;
          const searchResult = searcher2.searchIn(text);
          if (searchResult.isMatch) {
            const match = {
              score: searchResult.score,
              value: text,
              norm: norm2,
              indices: searchResult.indices
            };
            if (requireAllTokens) {
              match.matchedMask = searchResult.matchedMask;
              match.matchedTerms = searchResult.matchedTerms;
              match.termCount = searchResult.termCount;
            }
            const matches = [match];
            if (!requireAllTokens || this._coversAllTokens(matches)) {
              const result = {
                item: text,
                idx,
                matches
              };
              if (heap) {
                result.score = computeScoreSingle(result.matches, { ignoreFieldNorm });
                heap.insert(result);
              } else results.push(result);
            }
          }
        });
        return results;
      }
      _searchLogical(query) {
        const expression = parse(query, this.options);
        const keys = this._normalizedKeys();
        const evaluate = (node, item, idx) => {
          if (!("children" in node)) {
            const { keyId, searcher: searcher2 } = node;
            let matches;
            if (keyId === null) {
              matches = [];
              keys.forEach((key, keyIndex) => {
                matches.push(...this._findMatches({
                  key,
                  value: item[keyIndex],
                  searcher: searcher2
                }));
              });
            } else matches = this._findMatches({
              key: this._keyStore.get(keyId),
              value: this._myIndex.getValueForItemAtKeyId(item, keyId),
              searcher: searcher2
            });
            if (matches && matches.length) return [{
              idx,
              item,
              matches
            }];
            return [];
          }
          const { children, operator } = node;
          const res = [];
          for (let i = 0, len = children.length; i < len; i += 1) {
            const child = children[i];
            const result = evaluate(child, item, idx);
            if (result.length) res.push(...result);
            else if (operator === LogicalOperator.AND) return [];
          }
          return res;
        };
        const records = this._myIndex.records;
        const resultMap = /* @__PURE__ */ new Map();
        const results = [];
        records.forEach(({ $: item, i: idx }) => {
          if (isDefined(item)) {
            const expResults = evaluate(expression, item, idx);
            if (expResults.length) {
              if (!resultMap.has(idx)) {
                resultMap.set(idx, {
                  idx,
                  item,
                  matches: []
                });
                results.push(resultMap.get(idx));
              }
              expResults.forEach(({ matches }) => {
                resultMap.get(idx).matches.push(...matches);
              });
            }
          }
        });
        return results;
      }
      _searchObjectList(query, { heap, ignoreFieldNorm } = {}) {
        const searcher2 = this._getSearcher(query);
        const requireAllTokens = this.options.useTokenSearch && this.options.tokenMatch === "all";
        const { records } = this._myIndex;
        const keys = this._normalizedKeys();
        const results = heap ? null : [];
        records.forEach(({ $: item, i: idx }) => {
          if (!isDefined(item)) return;
          const matches = [];
          let anyKeyFailed = false;
          let hasInverse = false;
          keys.forEach((key, keyIndex) => {
            const keyMatches = this._findMatches({
              key,
              value: item[keyIndex],
              searcher: searcher2
            });
            if (keyMatches.length) {
              matches.push(...keyMatches);
              if (keyMatches[0].hasInverse) hasInverse = true;
            } else anyKeyFailed = true;
          });
          if (hasInverse && anyKeyFailed) return;
          if (matches.length && (!requireAllTokens || this._coversAllTokens(matches))) {
            const result = {
              idx,
              item,
              matches
            };
            if (heap) {
              result.score = computeScoreSingle(result.matches, { ignoreFieldNorm });
              heap.insert(result);
            } else results.push(result);
          }
        });
        return results;
      }
      _findMatches({ key, value, searcher: searcher2 }) {
        if (!isDefined(value)) return [];
        const matches = [];
        if (isArray(value)) value.forEach(({ v: text, i: idx, n: norm2 }) => {
          if (!isDefined(text)) return;
          const searchResult = searcher2.searchIn(text);
          if (searchResult.isMatch) {
            const match = {
              score: searchResult.score,
              key,
              value: text,
              idx,
              norm: norm2,
              indices: searchResult.indices,
              hasInverse: searchResult.hasInverse
            };
            if (searchResult.termCount !== void 0) {
              match.matchedMask = searchResult.matchedMask;
              match.matchedTerms = searchResult.matchedTerms;
              match.termCount = searchResult.termCount;
            }
            matches.push(match);
          }
        });
        else {
          const { v: text, n: norm2 } = value;
          const searchResult = searcher2.searchIn(text);
          if (searchResult.isMatch) {
            const match = {
              score: searchResult.score,
              key,
              value: text,
              norm: norm2,
              indices: searchResult.indices,
              hasInverse: searchResult.hasInverse
            };
            if (searchResult.termCount !== void 0) {
              match.matchedMask = searchResult.matchedMask;
              match.matchedTerms = searchResult.matchedTerms;
              match.termCount = searchResult.termCount;
            }
            matches.push(match);
          }
        }
        return matches;
      }
      _coversAllTokens(matches) {
        const termCount = matches.length ? matches[0].termCount : void 0;
        if (termCount === void 0) return true;
        if (termCount <= 31) {
          let coverage2 = 0;
          for (let i = 0; i < matches.length; i++) coverage2 |= matches[i].matchedMask || 0;
          return coverage2 === 2 ** termCount - 1;
        }
        const coverage = /* @__PURE__ */ new Set();
        for (let i = 0; i < matches.length; i++) {
          const terms = matches[i].matchedTerms;
          if (terms) for (const t of terms) coverage.add(t);
        }
        return coverage.size === termCount;
      }
    };
    Fuse2.version = "7.5.0";
    Fuse2.createIndex = createIndex;
    Fuse2.parseIndex = parseIndex;
    Fuse2.config = Config;
    Fuse2.match = function(pattern, text, options) {
      if (options && options.useTokenSearch) throw new Error(FUSE_MATCH_TOKEN_SEARCH_UNSUPPORTED);
      return createSearcher(pattern, {
        ...Config,
        ...options
      }).searchIn(text);
    };
    Fuse2.parseQuery = parse;
    register(ExtendedSearch);
    register(TokenSearch);
    Fuse2.use = function(...plugins) {
      plugins.forEach((plugin) => register(plugin));
    };
    var entry_default = Fuse2;
    module2.exports = entry_default;
  }
});

// plugins/stuffbucket/router/scripts/search.js
var require_search = __commonJS({
  "plugins/stuffbucket/router/scripts/search.js"(exports2, module2) {
    function stem(word) {
      let w = word.toLowerCase();
      if (w.length < 4) return w;
      const rules = [
        [/ational$/, "ate"],
        [/tional$/, "tion"],
        [/encies$/, "ence"],
        [/izing$/, "ize"],
        [/ising$/, "ise"],
        [/ating$/, "ate"],
        [/ities$/, "ity"],
        [/ness$/, ""],
        [/ment$/, ""],
        [/ings$/, ""],
        [/tion$/, "t"],
        [/sion$/, "s"],
        [/ling$/, "le"],
        [/ally$/, "al"],
        [/ful$/, ""],
        [/ing$/, ""],
        [/ies$/, "y"],
        [/ous$/, ""],
        [/ive$/, ""],
        [/ble$/, ""],
        [/ers$/, ""],
        [/ion$/, ""],
        [/ed$/, ""],
        [/ly$/, ""],
        [/es$/, ""],
        [/er$/, ""],
        [/al$/, ""],
        [/s$/, ""]
      ];
      for (const [pattern, replacement] of rules) {
        if (pattern.test(w)) {
          const stemmed = w.replace(pattern, replacement);
          if (stemmed.length >= 3) return stemmed;
        }
      }
      return w;
    }
    function stemTokens(str) {
      return str.toLowerCase().split(/[\s,\-_]+/).filter((t) => t.length >= 2).map(stem);
    }
    var LOOKUP_SUFFIXES = [
      "ation",
      "ment",
      "ness",
      "ting",
      "ing",
      "ble",
      "ous",
      "ive",
      "ful",
      "ize",
      "ise",
      "ted",
      "led",
      "ged",
      "ked",
      "ned",
      "red",
      "sed",
      "ed",
      "ly",
      "er",
      "es",
      "al",
      "s"
    ];
    function lookupTerm(idx, term) {
      if (idx[term]) return idx[term];
      for (const sfx of LOOKUP_SUFFIXES) {
        if (term.length > sfx.length + 2 && term.endsWith(sfx)) {
          const base = term.slice(0, -sfx.length);
          if (idx[base]) return idx[base];
          if (idx[base + "e"]) return idx[base + "e"];
        }
      }
      return null;
    }
    var FUSE_CONFIG = {
      keys: [
        { name: "name", weight: 3 },
        { name: "tags", weight: 2 },
        { name: "_stemmed", weight: 1.5 },
        { name: "description", weight: 1 }
      ],
      threshold: 0.4,
      ignoreLocation: true,
      includeScore: true,
      useExtendedSearch: false
    };
    function createFuse2(skills, Fuse2) {
      const enriched = skills.map((s) => ({
        ...s,
        _stemmed: stemTokens(
          [s.name, s.description, ...s.tags || []].join(" ")
        ).join(" ")
      }));
      return {
        fuse: new Fuse2(enriched, FUSE_CONFIG),
        items: enriched
      };
    }
    function blendedSearch2(query, { fuse, items, semanticIdx: semanticIdx2 = null, idField = "name" }) {
      if (!query) return items;
      let semIds = null;
      if (semanticIdx2) {
        const terms = query.toLowerCase().match(/\b[a-z][a-z0-9]+\b/g);
        if (terms && terms.length) {
          const scores = {};
          let anyHit = false;
          for (const term of terms) {
            const matches = lookupTerm(semanticIdx2, term);
            if (matches) {
              anyHit = true;
              for (const [id, score] of matches) {
                scores[id] = Math.max(scores[id] || 0, score);
              }
            }
          }
          if (anyHit) {
            semIds = Object.entries(scores).filter(([, s]) => s >= 0.35).sort(([, a], [, b]) => b - a).map(([id]) => id);
          }
        }
      }
      const stemmedQuery = stemTokens(query).join(" ");
      const rawResults = fuse.search(query);
      const stemResults = stemmedQuery !== query.toLowerCase() ? fuse.search(stemmedQuery) : [];
      const fuseMap = /* @__PURE__ */ new Map();
      for (const r of [...rawResults, ...stemResults]) {
        const id = r.item[idField];
        const existing = fuseMap.get(id);
        if (!existing || r.score < existing.score) {
          fuseMap.set(id, r);
        }
      }
      const fuseRanked = Array.from(fuseMap.values()).sort(
        (a, b) => a.score - b.score
      );
      if (semIds && semIds.length > 0) {
        const itemMap = new Map(items.map((i) => [i[idField], i]));
        const seen = /* @__PURE__ */ new Set();
        const result = [];
        for (const id of semIds) {
          const item = itemMap.get(id);
          if (item) {
            result.push(item);
            seen.add(id);
          }
        }
        for (const r of fuseRanked) {
          const id = r.item[idField];
          if (!seen.has(id)) {
            seen.add(id);
            result.push(r.item);
          }
        }
        return result;
      }
      return fuseRanked.map((r) => r.item);
    }
    module2.exports = { stem, stemTokens, lookupTerm, createFuse: createFuse2, blendedSearch: blendedSearch2 };
  }
});

// plugins/stuffbucket/router/scripts/runtime-paths.js
var require_runtime_paths = __commonJS({
  "plugins/stuffbucket/router/scripts/runtime-paths.js"(exports2, module2) {
    "use strict";
    var fs2 = require("fs");
    var path2 = require("path");
    var ENTRY_PREFIX = ["plugins", "stuffbucket"];
    var SKILL_NAME = /^[a-z0-9][a-z0-9-]*$/;
    var ROUTER_DIR = ["router"];
    var INDEX_FILE = "index.json";
    var SEMANTIC_FILE = "semantic-index.json";
    var MANIFEST_CANDIDATES = [
      { parts: ["plugin.json"], label: "plugin.json" },
      {
        parts: [".claude-plugin", "plugin.json"],
        label: ".claude-plugin/plugin.json"
      }
    ];
    function isBelow(parent, child) {
      return child !== parent && child.startsWith(parent + path2.sep);
    }
    function lexists(file) {
      try {
        fs2.lstatSync(file);
        return true;
      } catch {
        return false;
      }
    }
    function canonical(file, label) {
      try {
        return fs2.realpathSync(file);
      } catch {
        throw new Error(`${label} not found`);
      }
    }
    function resolveMarker(file, boundary, label) {
      const real = canonical(file, label);
      if (!isBelow(boundary, real)) {
        throw new Error(`${label} resolves outside the catalog root`);
      }
      return real;
    }
    function resolvePluginManifest(pluginRoot) {
      for (const candidate of MANIFEST_CANDIDATES) {
        const file = path2.join(pluginRoot, ...candidate.parts);
        if (lexists(file)) {
          return resolveMarker(file, pluginRoot, candidate.label);
        }
      }
      throw new Error(
        "Plugin manifest not found (expected plugin.json or .claude-plugin/plugin.json)"
      );
    }
    function resolveCatalogLayout2(rootArg) {
      if (typeof rootArg !== "string" || rootArg.length === 0 || rootArg.includes("\0")) {
        throw new Error(
          "A catalog root directory argument is required (repository or plugin root)"
        );
      }
      let root;
      try {
        root = fs2.realpathSync(path2.resolve(rootArg));
      } catch {
        throw new Error("Catalog root does not exist or is not accessible");
      }
      if (!fs2.statSync(root).isDirectory()) {
        throw new Error("Catalog root is not a directory");
      }
      const repoPluginRoot = path2.join(root, ...ENTRY_PREFIX);
      const isRepo = lexists(path2.join(repoPluginRoot, ...ROUTER_DIR, INDEX_FILE));
      const isPlugin = lexists(path2.join(root, ...ROUTER_DIR, INDEX_FILE));
      if (isRepo && isPlugin) {
        throw new Error(
          "Catalog root is ambiguous: it matches both the repository and plugin layouts"
        );
      }
      if (!isRepo && !isPlugin) {
        throw new Error(
          "Catalog root matches neither the repository layout (plugins/stuffbucket/router/index.json) nor the plugin layout (router/index.json)"
        );
      }
      const kind = isRepo ? "repository" : "plugin";
      const declaredPluginRoot = isRepo ? repoPluginRoot : root;
      const pluginRoot = canonical(declaredPluginRoot, "Plugin root");
      if (pluginRoot !== root && !isBelow(root, pluginRoot)) {
        throw new Error("Plugin root resolves outside the catalog root");
      }
      const routerDir = path2.join(pluginRoot, ...ROUTER_DIR);
      const indexPath = resolveMarker(
        path2.join(routerDir, INDEX_FILE),
        pluginRoot,
        "index.json"
      );
      const semanticFile = path2.join(routerDir, SEMANTIC_FILE);
      const semanticPath = lexists(semanticFile) ? resolveMarker(semanticFile, pluginRoot, "semantic-index.json") : semanticFile;
      const pluginManifestPath = resolvePluginManifest(pluginRoot);
      return {
        kind,
        root,
        pluginRoot,
        indexPath,
        semanticPath,
        pluginManifestPath
      };
    }
    function invalid(reason) {
      return new Error(`Invalid skill path: ${reason}`);
    }
    function parseEntry(entry) {
      if (typeof entry !== "string" || entry.length === 0) {
        throw invalid("expected a non-empty string");
      }
      if (entry.includes("\0")) throw invalid("contains a NUL byte");
      if (entry.includes("\\")) throw invalid("contains a backslash");
      if (entry.startsWith("/")) throw invalid("must be relative");
      const segments = entry.split("/");
      if (segments.some((s) => s === "")) throw invalid("contains an empty segment");
      if (segments.some((s) => s === "." || s === "..")) {
        throw invalid("contains a dot segment");
      }
      if (segments.length !== ENTRY_PREFIX.length + 2 || segments[0] !== ENTRY_PREFIX[0] || segments[1] !== ENTRY_PREFIX[1] || segments[2] !== "catalog") {
        throw invalid("expected plugins/stuffbucket/catalog/<name>");
      }
      const name = segments[3];
      if (!SKILL_NAME.test(name)) throw invalid("malformed skill name");
      return name;
    }
    function resolveSkillDirectory(layout, indexEntryPath) {
      const name = parseEntry(indexEntryPath);
      const catalogRoot = canonical(
        path2.join(layout.pluginRoot, "catalog"),
        "Skill catalog"
      );
      if (!isBelow(layout.pluginRoot, catalogRoot)) {
        throw new Error("Skill catalog resolves outside the plugin root");
      }
      const declaredSkillDir = path2.join(catalogRoot, name);
      let dirStat;
      try {
        dirStat = fs2.lstatSync(declaredSkillDir);
      } catch {
        throw new Error(`Skill directory not found for ${indexEntryPath}`);
      }
      if (dirStat.isSymbolicLink()) {
        throw invalid("skill directory is a symlink");
      }
      if (!dirStat.isDirectory()) {
        throw invalid("skill path is not a directory");
      }
      const skillDir = canonical(declaredSkillDir, `Skill directory for ${indexEntryPath}`);
      if (!isBelow(catalogRoot, skillDir)) {
        throw new Error("Skill directory resolves outside the skill catalog");
      }
      return skillDir;
    }
    function resolveSkillManifestPath2(layout, indexEntryPath) {
      const skillDir = resolveSkillDirectory(layout, indexEntryPath);
      const manifest = canonical(
        path2.join(skillDir, "SKILL.md"),
        `SKILL.md for ${indexEntryPath}`
      );
      if (!isBelow(skillDir, manifest)) {
        throw new Error("SKILL.md resolves outside the skill directory");
      }
      if (!fs2.statSync(manifest).isFile()) {
        throw new Error("SKILL.md is not a file");
      }
      return manifest;
    }
    var RESOURCE_ROOTS = /* @__PURE__ */ new Set(["assets", "references", "scripts", "templates"]);
    function parseResourcePath(resourcePath) {
      if (typeof resourcePath !== "string" || resourcePath.length === 0) {
        throw invalid("resource path must be a non-empty string");
      }
      if (resourcePath.includes("\0")) throw invalid("resource path contains a NUL byte");
      if (resourcePath.includes("\\")) throw invalid("resource path contains a backslash");
      if (resourcePath.startsWith("/")) throw invalid("resource path must be relative");
      const segments = resourcePath.split("/");
      if (segments.length < 2 || !RESOURCE_ROOTS.has(segments[0])) {
        throw invalid(
          "resource path must start with assets/, references/, scripts/, or templates/"
        );
      }
      if (segments.some((segment) => segment === "")) {
        throw invalid("resource path contains an empty segment");
      }
      if (segments.some((segment) => segment === "." || segment === "..")) {
        throw invalid("resource path contains a dot segment");
      }
      return segments;
    }
    function resolveSkillResourcePath2(layout, indexEntryPath, resourcePath) {
      const skillDir = resolveSkillDirectory(layout, indexEntryPath);
      const segments = parseResourcePath(resourcePath);
      let current = skillDir;
      for (let index = 0; index < segments.length; index++) {
        current = path2.join(current, segments[index]);
        let stat;
        try {
          stat = fs2.lstatSync(current);
        } catch {
          throw new Error(`Skill resource not found: ${resourcePath}`);
        }
        if (stat.isSymbolicLink()) {
          throw invalid("skill resource contains a symlink");
        }
        if (index < segments.length - 1 && !stat.isDirectory()) {
          throw invalid("skill resource parent is not a directory");
        }
        if (index === segments.length - 1 && !stat.isFile()) {
          throw invalid("skill resource is not a file");
        }
      }
      const resource = canonical(current, `Skill resource ${resourcePath}`);
      if (!isBelow(skillDir, resource)) {
        throw new Error("Skill resource resolves outside the skill directory");
      }
      return resource;
    }
    module2.exports = {
      resolveCatalogLayout: resolveCatalogLayout2,
      resolveSkillManifestPath: resolveSkillManifestPath2,
      resolveSkillResourcePath: resolveSkillResourcePath2
    };
  }
});

// plugins/stuffbucket/router/routing-policy.js
var require_routing_policy = __commonJS({
  "plugins/stuffbucket/router/routing-policy.js"(exports2, module2) {
    "use strict";
    var ROUTING_POLICY2 = `Stuffbucket provides packaged workflows through the \`list_skills\` and \`get_skill\` MCP tools.

Routing policy:
- If the user includes the phrase \`use stuffbucket\`, always consult the catalog before answering.
- If you know an exact skill name or qualified \`namespace/name\` ID, call \`get_skill\` directly.
- Otherwise, when a Stuffbucket workflow may help, call \`list_skills\` with a short task description, select the best match, then call \`get_skill\`.
- When a loaded skill names a bundled file, call \`get_skill\` again with its skill name and the relative \`resource\` path.
- Retrieve resources by default. Execute only a \`scripts/\` resource, only when the workflow calls for it and current permissions allow it, by setting \`execute: true\` and passing \`scriptArgs\`; retrieval never implies execution.
- If no useful match exists or the tools are unavailable, continue without inventing a result.

Catalog skills are MCP-managed rather than native skills. Follow any loaded skill subject to user and repository instructions.`;
    module2.exports = { ROUTING_POLICY: ROUTING_POLICY2 };
  }
});

// plugins/stuffbucket/router/scripts/mcp-server.js
var fs = require("fs");
var path = require("path");
var readline = require("readline");
var { spawnSync } = require("child_process");
var { TextDecoder } = require("util");
var Fuse = require_fuse();
var { createFuse, blendedSearch } = require_search();
var {
  resolveCatalogLayout,
  resolveSkillManifestPath,
  resolveSkillResourcePath
} = require_runtime_paths();
var { ROUTING_POLICY } = require_routing_policy();
function startupFail(message) {
  process.stderr.write(`stuffbucket: ${message}
`);
  process.exit(1);
}
var LAYOUT;
var PLUGIN_VERSION;
try {
  LAYOUT = resolveCatalogLayout(process.argv[2]);
  PLUGIN_VERSION = readPluginVersion(LAYOUT.pluginManifestPath);
} catch (err) {
  startupFail(err.message);
}
function readPluginVersion(manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (typeof manifest.version !== "string" || manifest.version === "") {
    throw new Error("Plugin manifest has no version");
  }
  return manifest.version;
}
var INDEX_PATH = LAYOUT.indexPath;
var NAMESPACE_CONFIG_ENV = "STUFFBUCKET_NAMESPACES";
var MAX_RESOURCE_BYTES = 1024 * 1024;
var SCRIPT_TIMEOUT_MS = 3e4;
var MAX_SCRIPT_OUTPUT_BYTES = 1024 * 1024;
var RESOURCE_MIME_TYPES = /* @__PURE__ */ new Map([
  [".avif", "image/avif"],
  [".bin", "application/octet-stream"],
  [".bmp", "image/bmp"],
  [".gif", "image/gif"],
  [".gz", "application/gzip"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".ogg", "audio/ogg"],
  [".otf", "font/otf"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".tar", "application/x-tar"],
  [".ttf", "font/ttf"],
  [".wasm", "application/wasm"],
  [".wav", "audio/wav"],
  [".webm", "video/webm"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".zip", "application/zip"]
]);
var TOOLS = [
  {
    name: "list_skills",
    description: "Search enabled packaged skills by namespace and intent.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Keyword to filter skills by name, description, or tags. Omit to return all in the selected namespaces."
        },
        namespaces: {
          type: "array",
          description: "Enabled namespace IDs to include as a union. Omit to search all enabled namespaces.",
          items: { type: "string" },
          uniqueItems: true
        }
      },
      additionalProperties: false
    }
  },
  {
    name: "get_skill",
    description: "Load skill instructions, retrieve a bundled text or binary resource, or explicitly run a bundled script by globally unique name or namespace/name. Binary resources use an MCP embedded resource block with a base64 blob and MIME type when known.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Skill name or qualified namespace/name, e.g. git-workflow-skill or general/git-workflow-skill."
        },
        namespace: {
          type: "string",
          description: "Optional namespace used to disambiguate a skill name."
        },
        resource: {
          type: "string",
          description: "Optional relative file under references/, scripts/, assets/, or templates/. Omit to load SKILL.md."
        },
        execute: {
          type: "boolean",
          description: "Set true to execute the selected scripts/ resource. This is explicit and never implied by retrieval.",
          default: false
        },
        scriptArgs: {
          type: "array",
          description: "Arguments passed verbatim to an explicitly executed script without shell interpolation.",
          items: { type: "string", maxLength: 4096 },
          maxItems: 32
        }
      },
      required: ["name"],
      additionalProperties: false
    }
  }
];
function buildTools() {
  const namespaces = NAMESPACE_CONFIGURATION.enabledInventory;
  const namespaceIds = [...NAMESPACE_CONFIGURATION.enabledIds];
  const namespaceSummary = namespaces.map((namespace) => `${namespace.id} (${namespace.count})`).join(", ") || "none";
  const listProperties = { ...TOOLS[0].inputSchema.properties };
  const getProperties = { ...TOOLS[1].inputSchema.properties };
  if (namespaceIds.length > 0) {
    listProperties.namespaces = {
      ...listProperties.namespaces,
      items: {
        ...listProperties.namespaces.items,
        enum: namespaceIds
      }
    };
    getProperties.namespace = {
      ...getProperties.namespace,
      enum: namespaceIds
    };
  } else {
    delete listProperties.namespaces;
    delete getProperties.namespace;
  }
  return [
    {
      ...TOOLS[0],
      description: `${TOOLS[0].description} Enabled: ${namespaceSummary}. Omit arguments to browse all enabled skills.`,
      inputSchema: {
        ...TOOLS[0].inputSchema,
        properties: listProperties
      }
    },
    {
      ...TOOLS[1],
      inputSchema: {
        ...TOOLS[1].inputSchema,
        properties: getProperties
      }
    }
  ];
}
function loadIndex() {
  return JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"));
}
function getNamespaceInventory(index = loadIndex()) {
  const counts = /* @__PURE__ */ new Map();
  for (const skill of index.skills || []) {
    const namespace = skill.namespace || "general";
    counts.set(namespace, (counts.get(namespace) || 0) + 1);
  }
  const definitions = Array.isArray(index.namespaces) ? index.namespaces : [{ id: "general", description: "General skills" }];
  return definitions.map((namespace) => ({
    id: namespace.id,
    description: namespace.description,
    count: counts.get(namespace.id) || 0
  })).filter((namespace) => namespace.count > 0);
}
function resolveNamespaceConfiguration(index = loadIndex()) {
  const inventory = getNamespaceInventory(index);
  const knownIds = new Set(inventory.map((namespace) => namespace.id));
  const raw = process.env[NAMESPACE_CONFIG_ENV];
  const normalized = raw?.trim().toLowerCase();
  let enabledIds;
  if (!normalized || normalized === "*" || normalized === "all") {
    enabledIds = new Set(knownIds);
  } else if (normalized === "none") {
    enabledIds = /* @__PURE__ */ new Set();
  } else {
    enabledIds = new Set(
      normalized.split(/[\s,]+/).filter(Boolean)
    );
    const unknown = [...enabledIds].filter((id) => !knownIds.has(id));
    if (unknown.length > 0) {
      startupFail(
        `${NAMESPACE_CONFIG_ENV} contains unknown namespace${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}. Valid namespaces: ${[...knownIds].join(", ")}`
      );
    }
  }
  return {
    inventory,
    enabledIds,
    enabledInventory: inventory.filter(
      (namespace) => enabledIds.has(namespace.id)
    )
  };
}
var NAMESPACE_CONFIGURATION = resolveNamespaceConfiguration();
var SEMANTIC_PATH = LAYOUT.semanticPath;
function loadSemanticIndex() {
  if (!fs.existsSync(SEMANTIC_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(SEMANTIC_PATH, "utf8"));
  } catch {
    return null;
  }
}
var searcher = null;
var cachedSkills = null;
var semanticIdx = null;
function getSearcher() {
  const index = loadIndex();
  if (cachedSkills === index.skills && searcher)
    return { searcher, skills: cachedSkills };
  cachedSkills = index.skills;
  searcher = createFuse(cachedSkills, Fuse);
  semanticIdx = loadSemanticIndex();
  return { searcher, skills: cachedSkills };
}
function searchSkills(query, candidates) {
  const s = candidates ? createFuse(candidates, Fuse) : getSearcher().searcher;
  if (candidates && semanticIdx === null) semanticIdx = loadSemanticIndex();
  return blendedSearch(query, {
    fuse: s.fuse,
    items: s.items,
    semanticIdx,
    idField: "name"
  });
}
function fuzzyFindSkill(skills, name) {
  const q = name.toLowerCase().trim();
  const qualified = skills.find((s) => s.id === q);
  if (qualified) return { exact: qualified, matches: [qualified] };
  const exactMatches = skills.filter((s) => s.name === q);
  if (exactMatches.length === 1) {
    return { exact: exactMatches[0], matches: exactMatches };
  }
  if (exactMatches.length > 1) {
    return { exact: null, matches: exactMatches };
  }
  const prefixMatches = skills.filter(
    (s) => s.name.startsWith(q) || q.startsWith(s.name)
  );
  if (prefixMatches.length === 1)
    return { exact: prefixMatches[0], matches: prefixMatches };
  const fuseResults = searchSkills(q, skills);
  if (fuseResults.length > 0) {
    if (fuseResults.length === 1) {
      return { exact: fuseResults[0], matches: fuseResults };
    }
    if (fuseResults[0].name.includes(q) || q.includes(fuseResults[0].name)) {
      return { exact: fuseResults[0], matches: fuseResults };
    }
    return { exact: null, matches: fuseResults };
  }
  return { exact: null, matches: [] };
}
function groupByFamily(skills) {
  const byName = new Map(skills.map((s) => [s.name, s]));
  const firstSegBuckets = /* @__PURE__ */ new Map();
  for (const s of skills) {
    const seg = s.name.split("-")[0];
    if (!firstSegBuckets.has(seg)) firstSegBuckets.set(seg, []);
    firstSegBuckets.get(seg).push(s);
  }
  const families = [];
  const claimed = /* @__PURE__ */ new Set();
  for (const [seg, members] of firstSegBuckets.entries()) {
    const root = byName.get(seg);
    const nonRoot = members.filter((m) => m.name !== seg);
    if (root && nonRoot.length >= 2 || members.length >= 3) {
      families.push({ seg, root, members });
      for (const m of members) claimed.add(m.name);
    }
  }
  families.sort((a, b) => b.members.length - a.members.length);
  const other = skills.filter((s) => !claimed.has(s.name));
  const lines = [];
  const truncDesc = (d, n = 140) => {
    if (!d) return "";
    const oneLine = d.replace(/\s+/g, " ").trim();
    return oneLine.length > n ? oneLine.slice(0, n - 1) + "\u2026" : oneLine;
  };
  for (const fam of families) {
    const { seg, root, members } = fam;
    const heading = root ? `## ${seg} (${members.length} skills, including root)` : `## ${seg} (${members.length} skills)`;
    lines.push(heading);
    const sorted = [...members].sort((a, b) => {
      if (a.name === seg) return -1;
      if (b.name === seg) return 1;
      return a.name.localeCompare(b.name);
    });
    const memberNames = new Set(sorted.map((m) => m.name));
    const depthFor = (name) => {
      if (name === seg) return 0;
      const parts = name.split("-");
      let depth = 1;
      for (let i = 2; i < parts.length; i++) {
        const prefix = parts.slice(0, i).join("-");
        if (memberNames.has(prefix)) depth++;
      }
      return depth;
    };
    for (const m of sorted) {
      const depth = depthFor(m.name);
      const indent = "  ".repeat(depth);
      lines.push(`${indent}- \`${m.name}\` \u2014 ${truncDesc(m.description)}`);
    }
    lines.push("");
  }
  if (other.length > 0) {
    lines.push(`## Other (${other.length} skills)`);
    other.sort((a, b) => a.name.localeCompare(b.name));
    for (const s of other) {
      lines.push(`- \`${s.name}\` \u2014 ${truncDesc(s.description)}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
function namespaceError(message, inventory, label = "Valid namespaces") {
  const choices = inventory.map(
    (namespace) => `${namespace.id} (${namespace.count}) \u2014 ${namespace.description}`
  ).join("; ");
  return {
    content: [
      {
        type: "text",
        text: `${message} ${label}: ${choices || "none"}.`
      }
    ],
    isError: true
  };
}
function selectNamespaces(index, rawNamespaces) {
  const inventory = NAMESPACE_CONFIGURATION.inventory;
  const enabledInventory = NAMESPACE_CONFIGURATION.enabledInventory;
  const enabledIds = NAMESPACE_CONFIGURATION.enabledIds;
  const enabledSkills = index.skills.filter(
    (skill) => enabledIds.has(skill.namespace || "general")
  );
  if (rawNamespaces === void 0 || rawNamespaces === null) {
    return { inventory: enabledInventory, selected: null, skills: enabledSkills };
  }
  const values = Array.isArray(rawNamespaces) ? rawNamespaces : typeof rawNamespaces === "string" ? rawNamespaces.split(/[\s,]+/) : null;
  if (!values || values.some((value) => typeof value !== "string")) {
    return {
      error: namespaceError(
        "namespaces must be an array of strings.",
        enabledInventory,
        "Enabled namespaces"
      )
    };
  }
  const selected = new Set(
    values.map((value) => value.trim().toLowerCase()).filter(Boolean)
  );
  if (selected.size === 0) {
    return { inventory: enabledInventory, selected: null, skills: enabledSkills };
  }
  const known = new Set(inventory.map((namespace) => namespace.id));
  const unknown = [...selected].filter((namespace) => !known.has(namespace));
  if (unknown.length > 0) {
    return {
      error: namespaceError(
        `Unknown namespace${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}.`,
        inventory
      )
    };
  }
  const disabled = [...selected].filter(
    (namespace) => !enabledIds.has(namespace)
  );
  if (disabled.length > 0) {
    return {
      error: namespaceError(
        `Namespace${disabled.length === 1 ? "" : "s"} disabled by ${NAMESPACE_CONFIG_ENV}: ${disabled.join(", ")}.`,
        enabledInventory,
        "Enabled namespaces"
      )
    };
  }
  return {
    inventory: enabledInventory,
    selected,
    skills: enabledSkills.filter(
      (skill) => selected.has(skill.namespace || "general")
    )
  };
}
function explicitlyNamesSkill(query, skill) {
  const queryTokens = query.toLowerCase().match(/[a-z0-9]+/g) || [];
  const skillTokens = skill.name.split("-");
  if (skill.name.endsWith("-mode")) {
    return queryTokens.includes(skillTokens[0]);
  }
  return skillTokens.every((token) => queryTokens.includes(token));
}
function handleListSkills(params) {
  const query = params && params.query;
  if (query !== void 0 && typeof query !== "string") {
    return {
      content: [{ type: "text", text: "query must be a string." }],
      isError: true
    };
  }
  const index = loadIndex();
  const selection = selectNamespaces(index, params && params.namespaces);
  if (selection.error) return selection.error;
  const explicitMatches = query ? selection.skills.filter(
    (skill) => skill.routing === "explicit" && explicitlyNamesSkill(query, skill)
  ) : [];
  const candidates = query ? selection.skills.filter(
    (skill) => skill.routing !== "explicit" || explicitMatches.includes(skill)
  ) : selection.skills;
  const rankedSkills = searchSkills(query, candidates);
  const explicitIds = new Set(explicitMatches.map((skill) => skill.id));
  const skills = [
    ...explicitMatches,
    ...rankedSkills.filter((skill) => !explicitIds.has(skill.id))
  ];
  if (!query) {
    const grouped = skills.length > 0 ? groupByFamily(skills) : `No Stuffbucket namespaces are enabled. Set ${NAMESPACE_CONFIG_ENV} to * or a namespace ID.`;
    return {
      content: [
        {
          type: "text",
          text: grouped
        }
      ]
    };
  }
  const summaries = skills.map((s) => ({
    id: s.id || `${s.namespace || "general"}/${s.name}`,
    name: s.name,
    namespace: s.namespace || "general",
    description: s.description,
    tags: s.tags
  }));
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(summaries, null, 2)
      }
    ]
  };
}
function buildRelatedFooter(skill) {
  try {
    const query = `${skill.name} ${skill.description || ""}`.trim();
    if (!query) return "";
    const namespace = skill.namespace || "general";
    const includeExplicit = skill.routing === "explicit";
    const candidates = loadIndex().skills.filter(
      (candidate) => (candidate.namespace || "general") === namespace && (includeExplicit || candidate.routing !== "explicit")
    );
    const family = skill.name.split("-")[0];
    const familyCandidates = candidates.filter(
      (candidate) => candidate.name === family || candidate.name.startsWith(`${family}-`)
    );
    const relatedCandidates = familyCandidates.length > 1 ? familyCandidates : candidates;
    const results = searchSkills(query, relatedCandidates).filter(
      (candidate) => candidate.id !== skill.id
    );
    const top = results.slice(0, 5);
    if (top.length === 0) return "";
    const trunc = (d, n = 100) => {
      if (!d) return "";
      const oneLine = d.replace(/\s+/g, " ").trim();
      return oneLine.length > n ? oneLine.slice(0, n - 1) + "\u2026" : oneLine;
    };
    const lines = ["", "---", "", "## Related skills", ""];
    for (const s of top) {
      lines.push(`- \`${s.name}\` \u2014 ${trunc(s.description)}`);
    }
    lines.push("");
    return "\n" + lines.join("\n");
  } catch {
    return "";
  }
}
function readSkillResource(resourcePath) {
  const stat = fs.statSync(resourcePath);
  if (stat.size > MAX_RESOURCE_BYTES) {
    throw new Error(
      `Resource is ${stat.size} bytes; maximum retrievable size is ${MAX_RESOURCE_BYTES} bytes`
    );
  }
  const bytes = fs.readFileSync(resourcePath);
  const mimeType = RESOURCE_MIME_TYPES.get(
    path.extname(resourcePath).toLowerCase()
  );
  if (!mimeType) {
    try {
      return {
        text: new TextDecoder("utf-8", { fatal: true }).decode(bytes)
      };
    } catch {
    }
  }
  return {
    blob: bytes.toString("base64"),
    ...mimeType ? { mimeType } : {}
  };
}
function skillResourceUri(skill, resourceName) {
  const segments = [
    skill.namespace || "general",
    skill.name,
    ...resourceName.split("/")
  ];
  return `stuffbucket://skills/${segments.map(encodeURIComponent).join("/")}`;
}
function scriptCommand(resourcePath) {
  switch (path.extname(resourcePath).toLowerCase()) {
    case ".sh":
    case ".bash":
      return { command: "sh", prefixArgs: [resourcePath] };
    case ".js":
    case ".cjs":
    case ".mjs":
      return { command: process.execPath, prefixArgs: [resourcePath] };
    case ".py":
      return { command: "python3", prefixArgs: [resourcePath] };
    default:
      throw new Error(
        "Executable skill resources must use .sh, .bash, .js, .cjs, .mjs, or .py"
      );
  }
}
function executeSkillScript(skill, resourceName, resourcePath, scriptArgs) {
  if (!resourceName.startsWith("scripts/")) {
    throw new Error("Only resources under scripts/ can be executed");
  }
  const invocation = scriptCommand(resourcePath);
  const skillDir = path.dirname(resolveSkillManifestPath(LAYOUT, skill.path));
  const result = spawnSync(
    invocation.command,
    [...invocation.prefixArgs, ...scriptArgs],
    {
      cwd: skillDir,
      encoding: "utf8",
      shell: false,
      timeout: SCRIPT_TIMEOUT_MS,
      maxBuffer: MAX_SCRIPT_OUTPUT_BYTES
    }
  );
  const execution = {
    skill: skill.name,
    script: resourceName,
    exitCode: result.status,
    signal: result.signal,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    timedOut: result.error?.code === "ETIMEDOUT"
  };
  if (result.error) execution.error = result.error.message;
  return {
    content: [{ type: "text", text: JSON.stringify(execution, null, 2) }],
    ...result.error || result.status !== 0 ? { isError: true } : {}
  };
}
function validateGetSkillResourceParams(params) {
  if (params.resource !== void 0 && (typeof params.resource !== "string" || !params.resource.trim())) {
    return "resource must be a non-empty string.";
  }
  if (params.execute !== void 0 && typeof params.execute !== "boolean") {
    return "execute must be a boolean.";
  }
  if (params.execute && params.resource === void 0) {
    return "execute requires a scripts/ resource.";
  }
  if (params.scriptArgs !== void 0) {
    if (!params.execute) return "scriptArgs requires execute: true.";
    if (!Array.isArray(params.scriptArgs) || params.scriptArgs.length > 32 || params.scriptArgs.some(
      (arg) => typeof arg !== "string" || arg.length > 4096 || arg.includes("\0")
    )) {
      return "scriptArgs must be an array of at most 32 strings, each at most 4096 characters and without NUL bytes.";
    }
  }
  return null;
}
function handleGetSkill(params) {
  if (!params || typeof params.name !== "string" || !params.name.trim()) {
    return {
      content: [{ type: "text", text: "Error: name parameter is required." }],
      isError: true
    };
  }
  const resourceParamError = validateGetSkillResourceParams(params);
  if (resourceParamError) {
    return {
      content: [{ type: "text", text: resourceParamError }],
      isError: true
    };
  }
  const index = loadIndex();
  let requestedName = params.name.trim().toLowerCase();
  let requestedNamespace = params.namespace;
  if (requestedNamespace !== void 0 && (typeof requestedNamespace !== "string" || !requestedNamespace.trim())) {
    return {
      content: [{ type: "text", text: "namespace must be a non-empty string." }],
      isError: true
    };
  }
  if (requestedNamespace) {
    requestedNamespace = requestedNamespace.trim().toLowerCase();
  }
  if (requestedName.includes("/")) {
    const parts = requestedName.split("/");
    if (parts.length !== 2 || parts.some((part) => !part)) {
      return {
        content: [
          {
            type: "text",
            text: "Qualified skill names must use namespace/name."
          }
        ],
        isError: true
      };
    }
    if (requestedNamespace && requestedNamespace !== parts[0]) {
      return {
        content: [
          {
            type: "text",
            text: `Conflicting namespaces: "${requestedNamespace}" and "${parts[0]}".`
          }
        ],
        isError: true
      };
    }
    [requestedNamespace, requestedName] = parts;
  }
  if (NAMESPACE_CONFIGURATION.enabledIds.size === 0) {
    return {
      content: [
        {
          type: "text",
          text: `No Stuffbucket namespaces are enabled. Set ${NAMESPACE_CONFIG_ENV} to * or a namespace ID.`
        }
      ],
      isError: true
    };
  }
  if (!requestedNamespace) {
    const exactCandidate = index.skills.find(
      (skill) => skill.name === requestedName
    );
    const candidateNamespace = exactCandidate?.namespace || "general";
    if (exactCandidate && !NAMESPACE_CONFIGURATION.enabledIds.has(candidateNamespace)) {
      return namespaceError(
        `Namespace disabled by ${NAMESPACE_CONFIG_ENV}: ${candidateNamespace}.`,
        NAMESPACE_CONFIGURATION.enabledInventory,
        "Enabled namespaces"
      );
    }
  }
  const selection = selectNamespaces(
    index,
    requestedNamespace ? [requestedNamespace] : void 0
  );
  if (selection.error) return selection.error;
  const { exact, matches } = fuzzyFindSkill(
    selection.skills,
    requestedName
  );
  if (exact) {
    const normalizedInput = params.name.toLowerCase().trim();
    const exactId = exact.id || `${exact.namespace || "general"}/${exact.name}`;
    const resolved = normalizedInput !== exact.name && normalizedInput !== exactId ? `Resolved "${params.name}" \u2192 ${exactId}

` : "";
    if (params.resource !== void 0) {
      const resourceName = params.resource.trim();
      try {
        const resourcePath = resolveSkillResourcePath(
          LAYOUT,
          exact.path,
          resourceName
        );
        if (params.execute) {
          return executeSkillScript(
            exact,
            resourceName,
            resourcePath,
            params.scriptArgs || []
          );
        }
        const resource = readSkillResource(resourcePath);
        if (resource.text !== void 0) {
          return {
            content: [{ type: "text", text: resolved + resource.text }]
          };
        }
        const content2 = [];
        if (resolved) {
          content2.push({ type: "text", text: resolved.trimEnd() });
        }
        content2.push({
          type: "resource",
          resource: {
            uri: skillResourceUri(exact, resourceName),
            ...resource
          }
        });
        return { content: content2 };
      } catch (err) {
        return {
          content: [
            {
              type: "text",
              text: `Cannot ${params.execute ? "execute" : "load"} resource "${resourceName}" from skill "${exact.name}": ${err.message}`
            }
          ],
          isError: true
        };
      }
    }
    let content;
    try {
      content = fs.readFileSync(
        resolveSkillManifestPath(LAYOUT, exact.path),
        "utf8"
      );
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Cannot load skill "${exact.name}": ${err.message}`
          }
        ],
        isError: true
      };
    }
    const relatedFooter = buildRelatedFooter(exact);
    return {
      content: [{ type: "text", text: resolved + content + relatedFooter }]
    };
  }
  if (matches.length > 0) {
    const suggestions = matches.slice(0, 3).map(
      (skill) => `  ${skill.id || `${skill.namespace || "general"}/${skill.name}`}: ${skill.description}`
    ).join("\n");
    return {
      content: [
        {
          type: "text",
          text: `No exact match for "${params.name}". Did you mean:
${suggestions}

Call get_skill with one of these names.`
        }
      ],
      isError: true
    };
  }
  const available = selection.skills.map((skill) => skill.id || `${skill.namespace || "general"}/${skill.name}`).join(", ");
  return {
    content: [
      {
        type: "text",
        text: `Skill "${params.name}" not found. Available: ${available}`
      }
    ],
    isError: true
  };
}
function handleRequest(request) {
  const { method, params, id } = request;
  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: {
            name: "skill-router",
            version: PLUGIN_VERSION
          },
          instructions: ROUTING_POLICY
        }
      };
    case "notifications/initialized":
      return null;
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: buildTools() }
      };
    case "tools/call": {
      const toolName = params && params.name;
      const toolArgs = params && params.arguments || {};
      let result;
      if (toolName === "list_skills") {
        result = handleListSkills(toolArgs);
      } else if (toolName === "get_skill") {
        result = handleGetSkill(toolArgs);
      } else {
        result = {
          content: [{ type: "text", text: `Unknown tool: ${toolName}` }],
          isError: true
        };
      }
      return { jsonrpc: "2.0", id, result };
    }
    default:
      if (id === void 0 || id === null) return null;
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` }
      };
  }
}
if (process.stdin.isTTY) {
  startRepl();
} else {
  startMcpTransport();
}
function startMcpTransport() {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    try {
      const request = JSON.parse(line);
      const response = handleRequest(request);
      if (response) {
        process.stdout.write(JSON.stringify(response) + "\n");
      }
    } catch (err) {
      const errorResponse = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: " + err.message }
      };
      process.stdout.write(JSON.stringify(errorResponse) + "\n");
    }
  });
}
function startRepl() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "skill-router> "
  });
  console.log("skill-router interactive mode");
  console.log("Commands:");
  console.log("  list [query]        List skills, optionally filtered");
  console.log("  get <name>          Load a skill by name (fuzzy matching)");
  console.log("  tools               Show available MCP tool definitions");
  console.log("  help                Show this help");
  console.log("  quit                Exit");
  console.log("");
  rl.prompt();
  rl.on("line", (line) => {
    const input = line.trim();
    if (!input) {
      rl.prompt();
      return;
    }
    const [cmd, ...rest] = input.split(/\s+/);
    const arg = rest.join(" ");
    switch (cmd.toLowerCase()) {
      case "list":
      case "ls": {
        const result = handleListSkills(arg ? { query: arg } : {});
        printResult(result);
        break;
      }
      case "get":
      case "load": {
        if (!arg) {
          console.log("Usage: get <skill-name>\n");
          break;
        }
        const result = handleGetSkill({ name: arg });
        printResult(result);
        break;
      }
      case "tools": {
        for (const tool of buildTools()) {
          console.log(`  ${tool.name}`);
          console.log(`    ${tool.description}`);
          const params = Object.keys(tool.inputSchema.properties || {});
          if (params.length) {
            console.log(`    params: ${params.join(", ")}`);
          }
        }
        console.log("");
        break;
      }
      case "help":
      case "?": {
        console.log("  list [query]        List skills, optionally filtered");
        console.log(
          "  get <name>          Load a skill by name (fuzzy matching)"
        );
        console.log(
          "  tools               Show available MCP tool definitions"
        );
        console.log("  help                Show this help");
        console.log("  quit                Exit");
        console.log("");
        break;
      }
      case "quit":
      case "exit":
      case "q": {
        rl.close();
        return;
      }
      default: {
        const result = handleGetSkill({ name: input });
        printResult(result);
        break;
      }
    }
    rl.prompt();
  });
  rl.on("close", () => {
    process.exit(0);
  });
}
function printResult(result) {
  if (!result || !result.content) return;
  for (const item of result.content) {
    if (item.type === "text") {
      console.log(item.text);
    }
  }
  if (result.isError) {
    console.log("");
  }
  console.log("");
}
/*! Bundled license information:

fuse.js/dist/fuse.cjs:
  (*!
   * Fuse.js v7.5.0 - Lightweight fuzzy-search (http://fusejs.io)
   *
   * Copyright (c) 2026 Kiro Risk (http://kiro.me)
   * All Rights Reserved. Apache Software License 2.0
   *
   * http://www.apache.org/licenses/LICENSE-2.0
   *)
*/
