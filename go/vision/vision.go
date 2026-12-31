// Package vision contains OpenCV (gocv) helpers backing the Robotmon JS API.
package vision

import (
	"errors"
	"image"
	"image/color"
	"math"
	"sort"

	"gocv.io/x/gocv"
)

// Match is a template-matching hit; X/Y is the top-left corner.
type Match struct {
	X, Y  int
	Score float64
}

// Circle is a detected circle (houghCircles).
type Circle struct {
	X, Y, R float64
}

// Point is a contour centre (findContours).
type Point struct {
	X, Y float64
}

// FromRGBA wraps tightly packed RGBA pixels and converts them to BGR.
func FromRGBA(width, height int, rgba []byte) (gocv.Mat, error) {
	if width <= 0 || height <= 0 || len(rgba) < width*height*4 {
		return gocv.NewMat(), errors.New("invalid RGBA frame")
	}
	src, err := gocv.NewMatFromBytes(height, width, gocv.MatTypeCV8UC4, rgba[:width*height*4])
	if err != nil {
		return gocv.NewMat(), err
	}
	defer src.Close()
	dst := gocv.NewMat()
	if err := gocv.CvtColor(src, &dst, gocv.ColorRGBAToBGR); err != nil {
		dst.Close()
		return gocv.NewMat(), err
	}
	return dst, nil
}

// clampRect intersects r with the image bounds.
func clampRect(m gocv.Mat, r image.Rectangle) image.Rectangle {
	return r.Intersect(image.Rect(0, 0, m.Cols(), m.Rows()))
}

// Crop returns a deep copy of the given region.
func Crop(m gocv.Mat, x, y, w, h int) (gocv.Mat, error) {
	r := clampRect(m, image.Rect(x, y, x+w, y+h))
	if r.Empty() {
		return gocv.NewMat(), errors.New("crop region is outside the image")
	}
	roi := m.Region(r)
	defer roi.Close()
	return roi.Clone(), nil
}

func Resize(m gocv.Mat, w, h int) (gocv.Mat, error) {
	if w <= 0 || h <= 0 {
		return gocv.NewMat(), errors.New("invalid resize size")
	}
	dst := gocv.NewMat()
	err := gocv.Resize(m, &dst, image.Pt(w, h), 0, 0, gocv.InterpolationLinear)
	return dst, err
}

// Modify crops (w/h == 0 means full) and resizes (rw/rh == 0 means no resize).
func Modify(m gocv.Mat, x, y, w, h, rw, rh int) (gocv.Mat, error) {
	cur := m.Clone()
	if w > 0 && h > 0 {
		c, err := Crop(cur, x, y, w, h)
		cur.Close()
		if err != nil {
			return gocv.NewMat(), err
		}
		cur = c
	}
	if rw > 0 && rh > 0 && (rw != cur.Cols() || rh != cur.Rows()) {
		r, err := Resize(cur, rw, rh)
		cur.Close()
		if err != nil {
			return gocv.NewMat(), err
		}
		cur = r
	}
	return cur, nil
}

// Encode encodes to JPEG (quality 1-100) or PNG (quality <= 0).
func Encode(m gocv.Mat, quality int) ([]byte, string, error) {
	var (
		buf *gocv.NativeByteBuffer
		err error
		f   = "png"
	)
	if quality > 0 {
		if quality > 100 {
			quality = 100
		}
		f = "jpeg"
		buf, err = gocv.IMEncodeWithParams(gocv.JPEGFileExt, m, []int{gocv.IMWriteJpegQuality, quality})
	} else {
		buf, err = gocv.IMEncode(gocv.PNGFileExt, m)
	}
	if err != nil {
		return nil, "", err
	}
	defer buf.Close()
	out := make([]byte, buf.Len())
	copy(out, buf.GetBytes())
	return out, f, nil
}

// Color returns r,g,b,a at x,y for gray, BGR or BGRA images.
func Color(m gocv.Mat, x, y int) (r, g, b, a int, err error) {
	if x < 0 || y < 0 || x >= m.Cols() || y >= m.Rows() {
		return 0, 0, 0, 0, errors.New("point is outside the image")
	}
	switch m.Channels() {
	case 1:
		v := int(m.GetUCharAt(y, x))
		return v, v, v, 255, nil
	case 3, 4:
		v := m.GetVecbAt(y, x)
		a = 255
		if len(v) == 4 {
			a = int(v[3])
		}
		return int(v[2]), int(v[1]), int(v[0]), a, nil
	}
	return 0, 0, 0, 0, errors.New("unsupported channel count")
}

// Smooth follows the legacy cvSmooth types used by Robotmon:
// 0/1 blur, 2 gaussian, 3 median, 4 bilateral.
func Smooth(m *gocv.Mat, smoothType, size int) error {
	if size <= 0 {
		size = 3
	}
	if size%2 == 0 {
		size++
	}
	dst := gocv.NewMat()
	defer dst.Close()
	var err error
	switch smoothType {
	case 2:
		err = gocv.GaussianBlur(*m, &dst, image.Pt(size, size), 0, 0, gocv.BorderDefault)
	case 3:
		err = gocv.MedianBlur(*m, &dst, size)
	case 4:
		err = gocv.BilateralFilter(*m, &dst, size, float64(size*2), float64(size/2))
	default:
		err = gocv.Blur(*m, &dst, image.Pt(size, size))
	}
	if err != nil {
		return err
	}
	return dst.CopyTo(m)
}

// InPlace runs op from m into a temporary Mat and copies the result back.
func InPlace(m *gocv.Mat, op func(dst *gocv.Mat) error) error {
	dst := gocv.NewMat()
	defer dst.Close()
	if err := op(&dst); err != nil {
		return err
	}
	return dst.CopyTo(m)
}

func Morph(m *gocv.Mat, w, h int, dilate bool) error {
	if w <= 0 {
		w = 3
	}
	if h <= 0 {
		h = 3
	}
	k := gocv.GetStructuringElement(gocv.MorphRect, image.Pt(w, h))
	defer k.Close()
	return InPlace(m, func(dst *gocv.Mat) error {
		if dilate {
			return gocv.Dilate(*m, dst, k)
		}
		return gocv.Erode(*m, dst, k)
	})
}

// InRange returns a BGR image keeping only pixels within [min,max] (B,G,R
// order, alpha ignored); others become black. With invert the selection is
// reversed (outRange).
func InRange(m gocv.Mat, minB, minG, minR, maxB, maxG, maxR float64, invert bool) (gocv.Mat, error) {
	src := m
	if m.Channels() == 1 {
		conv := gocv.NewMat()
		defer conv.Close()
		if err := gocv.CvtColor(m, &conv, gocv.ColorGrayToBGR); err != nil {
			return gocv.NewMat(), err
		}
		src = conv
	}
	mask := gocv.NewMat()
	defer mask.Close()
	if err := gocv.InRangeWithScalar(src, gocv.NewScalar(minB, minG, minR, 0), gocv.NewScalar(maxB, maxG, maxR, 255), &mask); err != nil {
		return gocv.NewMat(), err
	}
	if invert {
		if err := gocv.BitwiseNot(mask, &mask); err != nil {
			return gocv.NewMat(), err
		}
	}
	dst := gocv.NewMatWithSize(src.Rows(), src.Cols(), src.Type())
	dst.SetTo(gocv.NewScalar(0, 0, 0, 0))
	if err := src.CopyToWithMask(&dst, mask); err != nil {
		dst.Close()
		return gocv.NewMat(), err
	}
	return dst, nil
}

func toGray(m gocv.Mat) (gocv.Mat, error) {
	dst := gocv.NewMat()
	var err error
	switch m.Channels() {
	case 1:
		return m.Clone(), nil
	case 4:
		err = gocv.CvtColor(m, &dst, gocv.ColorBGRAToGray)
	default:
		err = gocv.CvtColor(m, &dst, gocv.ColorBGRToGray)
	}
	return dst, err
}

// FindContours returns the centres of external contours whose area is in
// [minArea, maxArea] (maxArea <= 0 means unbounded).
func FindContours(m gocv.Mat, minArea, maxArea float64) ([]Point, error) {
	gray, err := toGray(m)
	if err != nil {
		return nil, err
	}
	defer gray.Close()
	contours := gocv.FindContours(gray, gocv.RetrievalExternal, gocv.ChainApproxSimple)
	defer contours.Close()
	var out []Point
	for i := 0; i < contours.Size(); i++ {
		c := contours.At(i)
		area := gocv.ContourArea(c)
		if area < minArea || (maxArea > 0 && area > maxArea) {
			continue
		}
		r := gocv.BoundingRect(c)
		out = append(out, Point{X: float64(r.Min.X+r.Max.X) / 2, Y: float64(r.Min.Y+r.Max.Y) / 2})
	}
	return out, nil
}

func HoughCircles(m gocv.Mat, dp, minDist, p1, p2 float64, minR, maxR int) ([]Circle, error) {
	gray, err := toGray(m)
	if err != nil {
		return nil, err
	}
	defer gray.Close()
	circles := gocv.NewMat()
	defer circles.Close()
	if dp <= 0 {
		dp = 1
	}
	if err := gocv.HoughCirclesWithParams(gray, &circles, gocv.HoughGradient, dp, minDist, p1, p2, minR, maxR); err != nil {
		return nil, err
	}
	out := make([]Circle, 0, circles.Cols())
	for i := 0; i < circles.Cols(); i++ {
		v := circles.GetVecfAt(0, i)
		out = append(out, Circle{X: float64(v[0]), Y: float64(v[1]), R: float64(v[2])})
	}
	return out, nil
}

func matchResult(src, tmpl gocv.Mat) (gocv.Mat, error) {
	if tmpl.Cols() > src.Cols() || tmpl.Rows() > src.Rows() {
		return gocv.NewMat(), errors.New("template is larger than source image")
	}
	if src.Channels() != tmpl.Channels() {
		return gocv.NewMat(), errors.New("source and template channel counts differ")
	}
	res := gocv.NewMat()
	mask := gocv.NewMat()
	defer mask.Close()
	if err := gocv.MatchTemplate(src, tmpl, &res, gocv.TmCcoeffNormed, mask); err != nil {
		res.Close()
		return gocv.NewMat(), err
	}
	return res, nil
}

// FindImage returns the best match of tmpl in src.
func FindImage(src, tmpl gocv.Mat) (Match, error) {
	res, err := matchResult(src, tmpl)
	if err != nil {
		return Match{}, err
	}
	defer res.Close()
	_, maxVal, _, maxLoc := gocv.MinMaxLoc(res)
	return Match{X: maxLoc.X, Y: maxLoc.Y, Score: sanitize(float64(maxVal))}, nil
}

// FindImages returns up to limit matches with score >= threshold, best first.
// With withoutOverlap, each hit suppresses the template-sized area around it.
func FindImages(src, tmpl gocv.Mat, threshold float64, limit int, withoutOverlap bool) ([]Match, error) {
	res, err := matchResult(src, tmpl)
	if err != nil {
		return nil, err
	}
	defer res.Close()
	if limit <= 0 {
		limit = 10
	}
	tw, th := tmpl.Cols(), tmpl.Rows()
	out := []Match{}
	for len(out) < limit {
		_, maxVal, _, loc := gocv.MinMaxLoc(res)
		score := sanitize(float64(maxVal))
		if score < threshold {
			break
		}
		out = append(out, Match{X: loc.X, Y: loc.Y, Score: score})
		var r image.Rectangle
		if withoutOverlap {
			r = image.Rect(loc.X-tw+1, loc.Y-th+1, loc.X+tw, loc.Y+th)
		} else {
			r = image.Rect(loc.X, loc.Y, loc.X+1, loc.Y+1)
		}
		r = clampRect(res, r)
		roi := res.Region(r)
		roi.SetTo(gocv.NewScalar(-1, 0, 0, 0))
		roi.Close()
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Score > out[j].Score })
	return out, nil
}

// IdentityScore compares two images of the same size (1 = identical).
func IdentityScore(a, b gocv.Mat) (float64, error) {
	if a.Cols() != b.Cols() || a.Rows() != b.Rows() {
		return 0, errors.New("images must have the same size")
	}
	m, err := FindImage(a, b)
	return m.Score, err
}

func DrawCircle(m *gocv.Mat, x, y, radius int, r, g, b, a uint8) error {
	return gocv.Circle(m, image.Pt(x, y), radius, color.RGBA{R: r, G: g, B: b, A: a}, -1)
}

func sanitize(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return v
}