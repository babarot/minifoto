package immichtest

import (
	"bytes"
	"crypto/sha256"
	"image"
	"image/color"
	"image/jpeg"
	"math"
)

// tint is the color of a photo: a brightness, a yellow against blue and a
// red against green, in the steps a thumbhash has for them.
type tint struct{ l, p, q int }

// tint follows from the ID, so that a photo looks the same each time.
func (p *Photo) tint() tint {
	h := sha256.Sum256([]byte(p.ID))
	return tint{24 + int(h[0])%24, 22 + int(h[1])%20, 22 + int(h[2])%20}
}

func (t tint) color(brighter float64) color.RGBA {
	l, p, q := float64(t.l)/63+brighter, float64(t.p)/31.5-1, float64(t.q)/31.5-1
	b := l - 2.0/3*p
	r := (3*l - b + q) / 2
	to8 := func(v float64) uint8 { return uint8(math.Round(255 * min(1, max(0, v)))) }
	return color.RGBA{to8(r), to8(r - q), to8(b), 255}
}

// dimensions are those of the photo, or of a square when they are not
// known.
func (p *Photo) dimensions() (w, h float64) {
	if p.Width == 0 || p.Height == 0 {
		return 1, 1
	}
	return float64(p.Width), float64(p.Height)
}

// picture draws the photo: its color, with a band across it that shows
// which way is up. A thumbnail is 250 pixels on its short side, and a
// preview 1,440 on its long side.
func (p *Photo) picture(preview, edited bool) []byte {
	w, h := p.dimensions()
	if p.Edited && !edited {
		w, h = h, w
	}
	scale := 250 / min(w, h)
	if long := 1440 / max(w, h); preview || long < scale {
		scale = long
	}
	return p.draw(int(math.Round(w*scale)), int(math.Round(h*scale)))
}

func (p *Photo) draw(width, height int) []byte {
	size := image.Pt(max(1, width), max(1, height))
	img := image.NewRGBA(image.Rectangle{Max: size})
	row := func(c color.RGBA) []byte { return bytes.Repeat([]byte{c.R, c.G, c.B, c.A}, size.X) }
	flat, band := row(p.tint().color(0)), row(p.tint().color(0.15))
	for y := range size.Y {
		c := flat
		if y*4/size.Y == 1 {
			c = band
		}
		// Row by row: an original has millions of pixels
		copy(img.Pix[y*img.Stride:], c)
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, nil); err != nil {
		panic(err)
	}
	return out.Bytes()
}

// thumbhash is the color alone. The format has room for how the picture
// goes from one color to another, which is there, and says nothing.
func (p *Photo) thumbhash() []byte {
	w, h := p.dimensions()
	t := p.tint()
	head := t.l | t.p<<6 | t.q<<12
	lx, ly := 7, 7
	var shape int
	if w > h {
		ly = max(1, int(math.Round(7*h/w)))
		shape = ly | 1<<15
	} else {
		lx = max(1, int(math.Round(7*w/h)))
		shape = lx
	}
	parts := waves(max(3, lx), max(3, ly)) + 2*waves(3, 3)
	b := []byte{byte(head), byte(head >> 8), byte(head >> 16), byte(shape), byte(shape >> 8)}
	return append(b, bytes.Repeat([]byte{0x77}, (parts+1)/2)...)
}

// waves counts the parts of a channel with nx by ny of them, but the first,
// which is in the header.
func waves(nx, ny int) int {
	n := -1
	for y := range ny {
		for x := 0; x*ny < nx*(ny-y); x++ {
			n++
		}
	}
	return n
}
