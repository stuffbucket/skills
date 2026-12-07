package router

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
	"syscall"

	"github.com/stuffbucket/skills/server/internal/jsstr"
)

const MaxResourceBytes = 1024 * 1024

// resourceMimeTypes is the closed MIME table for binary resources; any other
// extension is returned as text when it decodes as UTF-8, else as a blob
// without a MIME type.
var resourceMimeTypes = map[string]string{
	".avif":  "image/avif",
	".bin":   "application/octet-stream",
	".bmp":   "image/bmp",
	".gif":   "image/gif",
	".gz":    "application/gzip",
	".ico":   "image/x-icon",
	".jpeg":  "image/jpeg",
	".jpg":   "image/jpeg",
	".mp3":   "audio/mpeg",
	".mp4":   "video/mp4",
	".ogg":   "audio/ogg",
	".otf":   "font/otf",
	".pdf":   "application/pdf",
	".png":   "image/png",
	".tar":   "application/x-tar",
	".ttf":   "font/ttf",
	".wasm":  "application/wasm",
	".wav":   "audio/wav",
	".webm":  "video/webm",
	".webp":  "image/webp",
	".woff":  "font/woff",
	".woff2": "font/woff2",
	".zip":   "application/zip",
}

// extname is Node's path.extname (POSIX and Windows agree for the paths
// the router passes: separators are already normalized).
func extname(p string) string {
	startDot, startPart, end := -1, 0, -1
	matchedSlash := true
	preDotState := 0
	for i := len(p) - 1; i >= 0; i-- {
		c := p[i]
		if c == '/' || c == os.PathSeparator {
			if !matchedSlash {
				startPart = i + 1
				break
			}
			continue
		}
		if end == -1 {
			matchedSlash = false
			end = i + 1
		}
		if c == '.' {
			if startDot == -1 {
				startDot = i
			} else if preDotState != 1 {
				preDotState = 1
			}
		} else if startDot != -1 {
			preDotState = -1
		}
	}
	if startDot == -1 || end == -1 || preDotState == 0 ||
		(preDotState == 1 && startDot == end-1 && startDot == startPart+1) {
		return ""
	}
	return p[startDot:end]
}

var errnoNames = map[syscall.Errno][2]string{
	syscall.ENOENT:  {"ENOENT", "no such file or directory"},
	syscall.EACCES:  {"EACCES", "permission denied"},
	syscall.EISDIR:  {"EISDIR", "illegal operation on a directory"},
	syscall.ENOTDIR: {"ENOTDIR", "not a directory"},
	syscall.EPERM:   {"EPERM", "operation not permitted"},
	syscall.ELOOP:   {"ELOOP", "too many symbolic links encountered"},
	syscall.EMFILE:  {"EMFILE", "too many open files"},
	syscall.EIO:     {"EIO", "i/o error"},
}

// nodeFSError formats a filesystem error the way Node's fs module does,
// e.g. "EACCES: permission denied, open '/path'".
func nodeFSError(err error, op, path string) error {
	var errno syscall.Errno
	if errors.As(err, &errno) {
		if n, ok := errnoNames[errno]; ok {
			return fmt.Errorf("%s: %s, %s '%s'", n[0], n[1], op, path)
		}
	}
	var pe *fs.PathError
	if errors.As(err, &pe) {
		return fmt.Errorf("%s, %s '%s'", pe.Err.Error(), op, path)
	}
	return err
}

type resourceData struct {
	isText   bool
	text     string
	blob     []byte
	mimeType string
}

func readSkillResource(path string) (resourceData, error) {
	st, err := os.Stat(path)
	if err != nil {
		return resourceData{}, nodeFSError(err, "stat", path)
	}
	if st.Size() > MaxResourceBytes {
		return resourceData{}, fmt.Errorf("Resource is %d bytes; maximum retrievable size is %d bytes", st.Size(), MaxResourceBytes)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return resourceData{}, nodeFSError(err, "open", path)
	}
	mime := resourceMimeTypes[jsstr.Lower(extname(path))]
	if mime == "" {
		if text, ok := jsstr.DecodeUTF8Fatal(data); ok {
			return resourceData{isText: true, text: text}, nil
		}
	}
	if data == nil {
		data = []byte{}
	}
	return resourceData{blob: data, mimeType: mime}, nil
}

// encodeURIComponent escapes everything except A-Z a-z 0-9 - _ . ! ~ * ' ( ).
func encodeURIComponent(s string) string {
	const hex = "0123456789ABCDEF"
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
			strings.IndexByte("-_.!~*'()", c) >= 0 {
			b.WriteByte(c)
			continue
		}
		b.WriteByte('%')
		b.WriteByte(hex[c>>4])
		b.WriteByte(hex[c&15])
	}
	return b.String()
}

func skillResourceURI(s *Skill, resourceName string) string {
	segments := append([]string{s.Namespace, s.Name}, strings.Split(resourceName, "/")...)
	for i, seg := range segments {
		segments[i] = encodeURIComponent(seg)
	}
	return "stuffbucket://skills/" + strings.Join(segments, "/")
}
