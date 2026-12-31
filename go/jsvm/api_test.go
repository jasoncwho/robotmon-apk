package jsvm

import (
	"encoding/json"
	"fmt"
	"reflect"
	"testing"

	"gocv.io/x/gocv"
)

func TestGetImageColors(t *testing.T) {
	img, err := gocv.NewMatFromBytes(1, 2, gocv.MatTypeCV8UC3, []byte{
		3, 2, 1,
		30, 20, 10,
	})
	if err != nil {
		t.Fatal(err)
	}

	vm := New(nil, "")
	handle := vm.putImage(img)
	defer vm.releaseImage(handle)

	result, err := vm.Run("get-image-colors", fmt.Sprintf(
		`JSON.stringify(getImageColors(%d, [{x: 0, y: 0}, {x: 1, y: 0}]))`,
		handle,
	))
	if err != nil {
		t.Fatal(err)
	}
	var colors []map[string]int
	if err := json.Unmarshal([]byte(result), &colors); err != nil {
		t.Fatal(err)
	}
	want := []map[string]int{
		{"r": 1, "g": 2, "b": 3, "a": 255},
		{"r": 10, "g": 20, "b": 30, "a": 255},
	}
	if !reflect.DeepEqual(colors, want) {
		t.Fatalf("getImageColors() = %#v, want %#v", colors, want)
	}
}

func TestGetImageColorsRejectsOutOfBoundsPoints(t *testing.T) {
	img, err := gocv.NewMatFromBytes(1, 1, gocv.MatTypeCV8UC3, []byte{0, 0, 0})
	if err != nil {
		t.Fatal(err)
	}

	vm := New(nil, "")
	handle := vm.putImage(img)
	defer vm.releaseImage(handle)

	if _, err := vm.Run("get-image-colors-bounds", fmt.Sprintf(
		`getImageColors(%d, [{x: 1, y: 0}])`,
		handle,
	)); err == nil {
		t.Fatal("getImageColors() succeeded for an out-of-bounds point")
	}
}

func TestGetUserPlan(t *testing.T) {
	vm := New(nil, "")

	result, err := vm.Run("get-user-plan", `getUserPlan()`)
	if err != nil {
		t.Fatal(err)
	}
	if result != "-1" {
		t.Fatalf("getUserPlan() = %q, want %q", result, "-1")
	}
}

func TestSendNormalMessage(t *testing.T) {
	vm := New(nil, "")

	result, err := vm.Run("send-normal-message", `typeof sendNormalMessage === 'function' && sendNormalMessage('title', 'body') === ''`)
	if err != nil {
		t.Fatal(err)
	}
	if result != "true" {
		t.Fatalf("sendNormalMessage check = %q, want %q", result, "true")
	}
}
