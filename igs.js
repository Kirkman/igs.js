// Root elements for manipulating styles
const root = document.documentElement;
let root_style = getComputedStyle(document.querySelector(':root'));

let screen_width = parseInt(root_style.getPropertyValue('--screen-width'));
let screen_height = parseInt(root_style.getPropertyValue('--screen-height'));

let scale_horiz = parseInt(root_style.getPropertyValue('--horizontal-scale'));
let scale_vert = parseInt(root_style.getPropertyValue('--vertical-scale'));

let display_width;
let display_height;

let loupe_size = parseInt(root_style.getPropertyValue('--loupe-size'));

let buffer_size = parseInt(root_style.getPropertyValue('--buffer-size'));

let buffer_horiz;
let buffer_vert;

let debug_flag = false;
let debug_mousemove = false;

let mouse_is_dragging = false;
let mouse_is_down = false;


// -------------------------
// JOSHDRAW JSON FORMAT FLAG
// -------------------------
//
// Version 1: fill pattern, border flag and drawing mode were explicit commands
//            in the history. Also, some older JSON files have differences with
//            handling of circles and text.
// Version 2: Attributes are now params set directly on each shape, similar
//            to the way `color` always was.
const JOSHDRAW_FORMAT_VERSION = 2;

// DEFAULT ATTRIBUTES
// These are JoshDraw's defaults, based on my preferences for drawing.
const DEFAULT_PATTERN_INDEX = 1;    // fill_patterns[1] is Solid
const DEFAULT_BORDER_FLAG = 0;      // no border around filled shapes
const DEFAULT_CORNER_FLAG = 0;      // no rounded corners on rectangles
const DEFAULT_DRAWING_MODE = 2;     // transparent
const DEFAULT_FONT_INDEX = 1;       // fonts[1], the 9pt system font
const DEFAULT_Z_INDEX = 0;          // for front/back functionality

// Commands that need fill pattern and border flag attributes.
const ACTIONS_FILL = [
	'draw_rect',
	'draw_polygon',
	'draw_ellipse',
	'draw_slice'
];

// Commands that need font attributes.
const ACTIONS_FONT = [
	'write_text'
];

// Commands that need drawing mode attribute.
const ACTIONS_DRAWING = [
	'draw_point',
	'draw_line',
	'draw_polyline',
	'draw_rect',
	'draw_polygon',
	'draw_ellipse',
	'draw_curve',
	'draw_slice',
	'write_text',
];

// Commands that can have rounded corners
const ACTIONS_CORNERS = [
	'draw_rect',
];

let current_tool = null;
let current_state = null;
let current_pattern = null;
let current_font = null;
let current_drawing_mode = null;
let border_flag = null;
let corner_flag = null;
let origin_x = null;
let origin_y = null;

let last_user_selected_tool = null;

let last_loupe_x = null;
let last_loupe_y = null;

let polygon_start_x = null;
let polygon_start_y = null;


const virtual_canvas = {
	// Data/memory size equals the screen.
	width: null,
	height: null,
	// Buffer changes size every time we blit
	buffer_width: null,
	buffer_height: null,
	data: [], // actual screen data
	buffer: [], // temporary buffer for blitting
	memory: [], // blit memory, same size as screen
	// IGS explicitly tracks the G> type 1 params, so it can recall them for type 2.
	last_blit_to_mem: [],
	palette: [],
	color: 0,
	init_data: function(w, h) {
		this.width = w;
		this.height = h;
		this.reset_data();
		this.reset_buffer();
		this.reset_memory();
	},
	reset_data: function() {
		this.data = Array(this.height).fill().map(() => Array(this.width).fill(0));
	},
	reset_buffer: function() {
		this.buffer_width = null;
		this.buffer_height = null;
		this.buffer = [];
	},
	reset_memory: function() {
		// IGS uses a blit memory that is the same size as the screen
		this.memory = Array(this.height).fill().map(() => Array(this.width).fill(0));;
	},
	set_palette: function(pal) {
		this.palette = [...pal];
	},
	update_palette: function(i, v) {
		this.palette[i] = v;
	},
	get_palette: function() {
		return this.palette;
	},
	get_palette_color: function(i) {
		return this.palette[i];
	},
	get_rgb_palette: function() {
		return this.palette.map(color => atari_to_rgb(color));
	},
	get_rgb_palette_color: function(i) {
		return atari_to_rgb(this.palette[i]);
	},
	set_color: function(c) {
		this.color = c;
	},
	get_color: function() {
		return this.color;
	},
	set_pixel: function(x, y, idx) {
		this.data[y][x] = idx;
	},
	get_pixel: function(x, y) {
		return this.data[y][x];
	},
	get_data: function() {
		return this.data.flat();
	},
	// IGS explicitly tracks the G> type 1 params to recall for type 2.
	save_blit: function(src_pts) {
		this.last_blit_to_mem = src_pts;
	},
	get_last_blit: function() {
		return this.last_blit_to_mem;
	},
	copy_to_buffer: function(src, src_pts) {
		this.reset_buffer();

		const x0 = src_pts[0][0];
		const y0 = src_pts[0][1];
		const x1 = src_pts[1][0];
		const y1 = src_pts[1][1];

		this.buffer_width = x1 - x0 + 1;
		this.buffer_height = y1 - y0 + 1;

		let src_ctx = null;
		if (src == 'virtual') {
			src_ctx = this.data;
		}
		else if (src == 'memory') {
			src_ctx = this.memory;
		}

		for (let y = 0; y < this.buffer_height; y++) {
			this.buffer.push( src_ctx[y0 + y].slice(x0, x0 + this.buffer_width) );
		}
	},
	get_buffer_pixel: function(x, y) {
		return this.buffer[y][x];
	},
	set_memory_pixel: function(x, y, idx) {
		this.memory[y][x] = idx;
	},
	get_memory_pixel: function(x, y) {
		return this.memory[y][x];
	},
	draw: function(ctx) {
		const w = ctx.canvas.width;
		const h = ctx.canvas.height;

		// Pre-calculate the RGBs for each palette spot
		const rgb_palette = this.get_rgb_palette();

		// Get the arrays ready
		let virtual_data = this.get_data();
		let canvas_data = ctx.getImageData(0, 0, w, h);

		// Fetch the color of each pixel on the virtual canvas, then push its R,G,B values into canvas imageData
		for (let i=0; i<virtual_data.length; i++) {
			let new_color_rgb = rgb_palette[virtual_data[i]];
			canvas_data.data[4*i] = new_color_rgb[0];
			canvas_data.data[4*i+1] = new_color_rgb[1];
			canvas_data.data[4*i+2] = new_color_rgb[2];
		}

		// Update the canvas with revised imageData
		ctx.putImageData(canvas_data, 0, 0);
	},
	translate: function(point, mx, my) {
		let x = point[0], y = point[1];
		x = parseInt(x) + parseInt(mx);
		y = parseInt(y) + parseInt(my);
		// Kludge to avoid out-of-bounds errors if we do in fact
		// translate some coordinates out of bounds.
		if (x < 0) { x = 0; }
		if (x >= this.width) { x = this.width - 1; }
		if (y < 0) { y = 0; }
		if (y >= this.height) { y = this.height - 1; }
		return [x, y];
	}
}

// Object for combining individual pixel updates for an HTML canvas into one batch update.
const batch_update = {
	width: null,
	height: null,
	ctx: null,
	img_data: null,
	rgb_palette: null,
	begin: function(ctx) {
		this.width = ctx.canvas.width;
		this.height = ctx.canvas.height;
		this.ctx = ctx;
		this.image_data = ctx.createImageData(this.width, this.height);
		this.rgb_palette = virtual_canvas.get_rgb_palette();
	},
	end: function() {
		this.ctx.putImageData(this.image_data, 0, 0);
		this.width = null;
		this.height = null;
		this.ctx = null;
		this.image_data = null;
		this.rgb_palette = null;
	},
	set_pixel: function(x, y, idx) {
		const rgb = this.rgb_palette[idx];
		const off = (y * this.width + x) * 4;
		this.image_data.data[off]     = rgb[0];
		this.image_data.data[off + 1] = rgb[1];
		this.image_data.data[off + 2] = rgb[2];
		this.image_data.data[off + 3] = 255;
	}
};

// Augment the original system font set -- sizes (8, 9, 10) --
// by doubling them to produce sizes 16, 18, and 20.

// Produce double-size version.
let fonts2 = fonts.map(font => scale_font_def(font, 2));

// Combine the two font arrays
fonts = fonts.concat(fonts2);

// Dynamically update all the names
fonts = fonts.map(font => ({
	...font,
	name: `${font.point} pt system (${font.max_cell_width}x${font.form_height})`
}));

const display = document.querySelector('.mouse-target');

const canvas = document.getElementById('paint-canvas');
const context = canvas.getContext('2d', {willReadFrequently: true});

const liveCanvas = document.getElementById('live-canvas');
const liveContext = liveCanvas.getContext('2d');

const cursorCanvas = document.getElementById('cursor-overlay');
const cursorContext = cursorCanvas.getContext('2d');

const patternCanvas = document.getElementById('pattern-canvas');
const patternContext = patternCanvas.getContext('2d');

const loupeContainer = document.querySelector('.loupe-container');

const loupeCanvas = document.getElementById('loupe-canvas');
const loupeContext = loupeCanvas.getContext('2d');



// Throttling Function
function throttleFunction(func, delay) {

	// Previously called time of the function
	let prev = 0;
	return (...args) => {
		// Current called time of the function
		let now = new Date().getTime();

		// If difference is greater
		// than delay call
		// the function again.
		if (now - prev > delay) {
			prev = now;

			// "..." is the spread operator here
			// returning the function with the
			// array of arguments
			return func(...args);
		}
	}
}


function debug(s) {
	if (debug_flag == true) {
		console.log(s);
	}
}

// Test if two arrays are equal.
function arraysEqual(a, b) {
	if (a === b) return true
	if (a.length !== b.length) return false
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false
	}
	return true
}


// shim layer with setTimeout fallback
window.requestAnimFrame = (function(){
	return  window.requestAnimationFrame       ||
	      window.webkitRequestAnimationFrame ||
	      window.mozRequestAnimationFrame    ||
	      function( callback ){
	        window.setTimeout(callback, delay);
	      };
})();

function disableSmoothing(ctx) {
	ctx['mozImageSmoothingEnabled'] = false;    /* Firefox */
	ctx['oImageSmoothingEnabled'] = false;      /* Opera */
	ctx['webkitImageSmoothingEnabled'] = false; /* Safari */
	ctx['msImageSmoothingEnabled'] = false;     /* IE */
	ctx['imageSmoothingEnabled'] = false;       /* standard */
}


// Take mouse coordinates and convert them to the virtual screen's coordinates
function translate_to_screen(sx, sy) {
	let px = Math.floor(sx/scale_horiz);
	let py = Math.floor(sy/scale_vert);

	// Subtract offset to account for buffer around the display area
	px = px - buffer_size;
	py = py - buffer_size;

	// Let mouse go out-of-bounds in the buffer, but keep cursor within canvas
	if (px < 0) { px = 0; }
	if (py < 0) { py = 0; }
	if (px > screen_width - 1) { px = screen_width - 1; }
	if (py > screen_height - 1) { py = screen_height - 1; }

	return [px, py];
}

// This function updates the JSON histories produced by older versions of JoshDraw
// so that those files can still be opened and edited correctly.
function fix_history(json) {
	// Treat unversioned JSON files as version 1.
	let version = Number(json.version) || 1;
	let history = json.history;

	if (version < 2) {
		history = upgrade_v1_v2(history);
		version = 2;
	}

	// // FOR FUTURE: Can add additional migrations if needed.
	// if (version < 3) {
	// 	history = upgrade_v2_v3(history);
	// 	version = 3;
	// }

	return history;
}

// VERSION 1 -> VERSION 2
// * Assign attributes directly to shapes and remove separate explicit `change_*` commands.
// * Change deprecated `draw_circle` to `draw_ellipse`.
function upgrade_v1_v2(old_history) {
	const new_history = [];

	// Local state for processing this file.
	const state = {
		pattern: fill_patterns[DEFAULT_PATTERN_INDEX].slug,
		border_flag: DEFAULT_BORDER_FLAG,
		mode: DEFAULT_DRAWING_MODE,
		font: fonts[DEFAULT_FONT_INDEX].point,
		effect: 0,
		rotation: 0,
	};

	for (const cmd of old_history) {
		// Non-command objects (e.g. hand-written comments and spacers) can be
		// passed through without parsing. history.load() will handle them.
		if (!('action' in cmd)) {
			new_history.push(cmd);
			continue;
		}

		switch (cmd.action) {
			// These three are no longer separate commands in JoshDraw,
			// so absorb their attributes into the global state.
			// They will be set explicitly on subsequent draw commands.
			case 'change_pattern':
				state.pattern = cmd.params.pattern;
				state.border_flag = cmd.params.border_flag;
				continue;

			case 'change_drawing_mode':
				state.mode = cmd.params.mode;
				continue;

			case 'change_font':
				state.font = cmd.params.font;
				state.effect = cmd.params.effect;
				state.rotation = cmd.params.rotation;
				continue;

			// This command was always superfluous, since I already was
			// recording the color as a parameter on all draw commands.
			case 'set_color':
				continue;

			// CONVERT CIRCLES TO ELLIPSES
			// No need for a separate tool/mode in JoshDraw when a circle *is* an ellipse.
			case 'draw_circle':
				new_history.push({
					action: 'draw_ellipse',
					params: {
						color: cmd.params.color,
						center: cmd.params.center,
						x_radius: cmd.params.radius,
						y_radius: cmd.params.radius,
						...get_attrs('draw_ellipse', state)
					}
				});
				break;

			// Push all other commands onto the history stack. If this is
			// a drawing command, the various fill/pattern/border attributes
			// will be set before pushing.
			default:
				cmd.params = {
					...cmd.params,
					...get_attrs(cmd.action, state)
				};
				new_history.push(cmd);
		}
	}

	return new_history;
}

// For a given action, get the relevant current global attributes
// and return them, for recording in this action's history entry.
// Also accepts an optional local `state` which can be checked
// instead of JD's globals. this is used by the upgrader functions.
function get_attrs(action, state) {
	const comp_attrs = {};
	const out_attrs = {};

	// If state was passed in, compare against this local state.
	if (state !== undefined) {
		for (key of Object.keys(state)) {
			comp_attrs[key] = state[key];
		}
	}
	// Otherwise, compare against JD's global state.
	else {
		comp_attrs.pattern = current_pattern.slug;
		comp_attrs.border_flag = border_flag;
		comp_attrs.corner_flag = corner_flag;
		comp_attrs.mode = current_drawing_mode;
		comp_attrs.font = current_font.point;
		comp_attrs.effect = 0;  // hard-coded for now
		comp_attrs.rotation = 0; // hard-coded for now
	}

	// Return only the parameters appropriate for this action
	if (ACTIONS_FILL.includes(action)) {
		out_attrs.pattern = comp_attrs.pattern;
		out_attrs.border_flag = comp_attrs.border_flag;
	}
	if (ACTIONS_DRAWING.includes(action)) {
		out_attrs.mode = comp_attrs.mode;
	}
	if (ACTIONS_FONT.includes(action)) {
		out_attrs.font = comp_attrs.font;
		out_attrs.effect = comp_attrs.effect;
		out_attrs.rotation = comp_attrs.rotation;
	}
	if (ACTIONS_CORNERS.includes(action)) {
		out_attrs.corner_flag = comp_attrs.corner_flag;
	}

	return out_attrs;
}



// This function takes a bitmap font glyph array and scales it up by an integer factor.
function scale_font_glyph(glyph, scale=2) {
	if (!Number.isInteger(scale) || scale < 1) {
		throw new Error('scale must be a positive integer');
	}

	const scaled = [];

	for (let y = 0; y < glyph.length; y++) {
		const row = glyph[y];
		const newRow = [];

		// Horizontal scaling
		for (let x = 0; x < row.length; x++) {
			const px = row[x];
			for (let i = 0; i < scale; i++) {
				newRow.push(px);
			}
		}

		// Vertical scaling
		for (let i = 0; i < scale; i++) {
			scaled.push([...newRow]);
		}
	}

	return scaled;
}

// This function takes a font definition file and scales it up by an integer factor.
function scale_font_def(font, scale=2) {
	return {
		...font,

		// There are only three fonts, so each ID increments by multiples of 3
		// depending on the scale factor.
		// e.g. 0 (1x) -> 3 (2x) -> 6 (3x) ... 1 (1x) -> 4 (2x) -> 7 (3x)
		id: font.id + (3 * (scale-1)),

		// All other values simple multiply by the scale factor.
		point: font.point * scale,
		top: font.top * scale,
		ascent: font.ascent * scale,
		half: font.half * scale,
		descent: font.descent * scale,
		bottom: font.bottom * scale,
		form_height: font.form_height * scale,
		max_char_width: font.max_char_width * scale,
		max_cell_width: font.max_cell_width * scale,

		// Call the scale_font_glyph() function for each glyph.
		characters: font.characters.map(glyph => scale_font_glyph(glyph, scale))
	};
}

function get_res_from_history() {
	const cmd = history.find('set_resolution');
	if (cmd != null) {
		const res_id = cmd.params.resolution;
		const user_resolution = resolutions.filter(elem => elem.id == res_id)[0];
		return user_resolution;
	}
	// Default to low if nothing found
	return 'low';
}



const button_load = document.querySelector('.load-json');
button_load.addEventListener('click', function(event) {

	document.querySelector('.step-1').style.display = 'none';
	document.querySelector('.step-2.upload').classList.remove('hidden');

});


const upload_input = document.querySelector('.upload-file');
upload_input.addEventListener('change', function(event) {
	// Hide intro modals
	document.querySelector('.modal-wrapper').classList.add('hidden');

	// Show the drawing canvases
	document.querySelector('.display-subcontainer').style.display = 'block';

	// Show the panes
	document.querySelector('.pane.disabled').classList.remove('disabled');

	// getting a hold of the file reference
	const file = event.target.files[0];

	// setting up the reader
	const reader = new FileReader();
	reader.readAsText(file, 'UTF-8');

	// Once the file has been read, parse the JSON and start the renderer.
	reader.onload = readerEvent => {
		const content = readerEvent.target.result; // this is the content!
		const json = JSON.parse(content);
		// Fix the history of older JSON files.
		// Primarily to deal with things like draw_circle and change_font.
		const clean_history = fix_history(json);
		// Now load the history
		history.load(clean_history);
		// Bind the attribute widget handlers and set JD defaults,
		// just like when creating new art from scratch.
		setup_attribute_widgets();
		// Render it all
		renderer.render();
	}
});




const button_create = document.querySelector('.create-new');
button_create.addEventListener('click', function(event) {
	document.querySelector('.step-1').style.display = 'none';
	document.querySelector('.step-2.create-new').classList.remove('hidden');

	document.querySelector('.widget-resolutions select').disabled = false;
	document.querySelector('.widget-palettes select').disabled = false;

	// Manually change the resolutions menu to select "Atari ST low" as the default.
	document.querySelector('.widget-resolutions select').dispatchEvent(new Event('change'));

	// Manually change the palette menu to select "Atari ST default" as the default.
	document.querySelector('.widget-palettes select').dispatchEvent(new Event('change'));

	// Enable the start button
	document.querySelector('.start').disabled = false;

});


const select_resolutions = document.querySelector('.widget-resolutions select');
select_resolutions.addEventListener('change', function(event) {

	// Get the chosen resolution
	const user_choice = document.querySelector('.widget-resolutions select').value;

	// Get the details of the user's chosen resolution
	const user_resolution = resolutions.filter(elem => elem.slug == user_choice)[0];

	// Populate select
	const widget = document.querySelector('.widget-palettes select');
	// First, empty any existing color schemes
	widget.replaceChildren();
	for (let elem of user_resolution.palettes) {
		widget.insertAdjacentHTML('beforeend', `<option value="${elem.id}">${elem.name}</option>`);
	}
});





const button_start = document.querySelector('.start');
button_start.addEventListener('click', function(event) {
	// Hide intro modals
	document.querySelector('.modal-wrapper').classList.add('hidden');
	document.querySelector('.step-2.create-new').classList.add('hidden');

	// Show the drawing canvases
	document.querySelector('.display-subcontainer').style.display = 'block';

	// Show the panes
	document.querySelector('.pane.disabled').classList.remove('disabled');

	// Get the user's choices
	const user_res_id = document.querySelector('.widget-resolutions select').value;
	const user_pal_id = document.querySelector('.widget-palettes select').value;

	set_resolution_palette(user_res_id, user_pal_id, true);

	setup_attribute_widgets();

});

// Moved all of this *out* of set_resolution_palette now that we're tracking attributes globally.
function setup_attribute_widgets() {

	// Set drawing attributes to JD defaults.
	border_flag = DEFAULT_BORDER_FLAG;
	corner_flag = DEFAULT_CORNER_FLAG;
	current_drawing_mode = DEFAULT_DRAWING_MODE;

	document.querySelector('#rounded-corners').checked = Boolean(DEFAULT_CORNER_FLAG);
	document.querySelector('#fill-border').checked = Boolean(DEFAULT_BORDER_FLAG);
	document.querySelector('.widget-drawing-mode select').value = DEFAULT_DRAWING_MODE;

	// Set a pointer to the chosen fill pattern (use JD default at startup).
	current_pattern = fill_patterns[DEFAULT_PATTERN_INDEX];

	// Set up patterns widget
	const pattern_select = document.querySelector('.widget-patterns select');

	// First, empty any existing buttons
	pattern_select.replaceChildren();

	for (let i=0; i<fill_patterns.length; i++) {
		let pattern_obj = fill_patterns[i];

		// This requires the use of my custom "Atari Patterns" fontset.
		// Also, for maximum cross-platform compatibility, requires select to be set to "multiple" rather than typical dropdown.
		let icon_code = (59392 + i).toString(16);

		pattern_select.insertAdjacentHTML('beforeend', `
			<option class="pattern-option pattern-${i}" value="${i}">&#x${icon_code}; ${pattern_obj.name}</option>
		`);
	}



	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	if (!pattern_select.hasAttribute('hasChangeHandler')) {
		// Change handler for pattern widget
		pattern_select.addEventListener('change', function(event) {
			// In order to show the pattern icons on all browsers, we're using the multi-select interface.
			// But we don't want to allow multiple selections. So check if someone *did* do multiple selections.
			if (this.selectedOptions.length > 1) {
				let wanted_opt = current_pattern.id;
				for (let opt of this.selectedOptions) {
					if (parseInt(opt.value) != parseInt(current_pattern.id)) {
						wanted_opt = parseInt(opt.value);
					}
				}
				this.value = wanted_opt;
			}


			// Set global current_pattern to new value.
			const new_pattern_index = parseInt(this.value);
			current_pattern = fill_patterns[new_pattern_index];

			// In the past, I recorded a `change_pattern` command here,
			// but that is no longer necessary since its attributes
			// now are recorded on each shape when it is drawn.
		});
		pattern_select.setAttribute('hasChangeHandler', 'true');
	}

	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	const border_flag_input = document.querySelector('#fill-border');
	if (!border_flag_input.hasAttribute('hasChangeHandler')) {
		// Change handler for fill-border input
		border_flag_input.addEventListener('change', function(event) {
			// Set global border_flag to new value.
			const current_fill_border_flag = this.checked;

			if (current_fill_border_flag == true || current_fill_border_flag == 'true' || current_fill_border_flag == 'checked') {
				border_flag = 1;
			}
			else {
				border_flag = 0;
			}

			// In the past, I recorded a `change_pattern` command here,
			// but that is no longer necessary since its attributes
			// now are recorded on each shape when it is drawn.
		});
		border_flag_input.setAttribute('hasChangeHandler', 'true');
	}

	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	const corner_flag_input = document.querySelector('#rounded-corners');
	if (!corner_flag_input.hasAttribute('hasChangeHandler')) {
		// Change handler for fill-border input
		corner_flag_input.addEventListener('change', function(event) {
			// Set global corner_flag to new value.
			const current_fill_corner_flag = this.checked;

			if (current_fill_corner_flag == true || current_fill_corner_flag == 'true' || current_fill_corner_flag == 'checked') {
				corner_flag = 1;
			}
			else {
				corner_flag = 0;
			}
		});
		corner_flag_input.setAttribute('hasChangeHandler', 'true');
	}



	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	const drawing_mode_select = document.querySelector('.widget-drawing-mode select');
	if (!drawing_mode_select.hasAttribute('hasChangeHandler')) {
		// Change handler for pattern widget
		drawing_mode_select.addEventListener('change', function(event) {
			// Set global current_pattern to new value.
			current_drawing_mode = parseInt(this.value);

			// In the past, I recorded a `change_drawing_mode` command here,
			// but that is no longer necessary since its attributes
			// now are recorded on each shape when it is drawn.
		});
		drawing_mode_select.setAttribute('hasChangeHandler', 'true');
	}



	// Set a pointer to the chosen color pattern
	current_font = fonts[DEFAULT_FONT_INDEX];

	// Set up fonts widget
	const font_select = document.querySelector('.widget-fonts select');

	// First, empty any existing buttons
	font_select.replaceChildren();

	for (let i=0; i<fonts.length; i++) {
		let font_obj = fonts[i];

		font_select.insertAdjacentHTML('beforeend', `
			<option class="font-option font-${i}" value="${i}">${font_obj.name}</option>
		`);
	}



	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	if (!font_select.hasAttribute('hasChangeHandler')) {
		// Change handler for font widget
		font_select.addEventListener('change', function(event) {
			// In order to show the font icons on all browsers, we're using the multi-select interface.
			// But we don't want to allow multiple selections. So check if someone *did* do multiple selections.
			if (this.selectedOptions.length > 1) {
				let wanted_opt = current_font.id;
				for (let opt of this.selectedOptions) {
					if (parseInt(opt.value) != parseInt(current_font.id)) {
						wanted_opt = parseInt(opt.value);
					}
				}
				this.value = wanted_opt;
			}


			// Set global current_font to new value.
			const new_font_index = parseInt(this.value);
			current_font = fonts[new_font_index];

			// In the past, I recorded a `change_font` command here,
			// but that is no longer necessary since its attributes
			// now are recorded on each shape when it is drawn.
		});
		font_select.setAttribute('hasChangeHandler', 'true');
	}

	// Manually change the mode menu to select "Replace" as the default.
	document.querySelector('.widget-drawing-mode select').dispatchEvent(new Event('change'));

	// Manually invoke change on border checkbox to read value.
	document.querySelector('#fill-border').dispatchEvent(new Event('change'));

	// Manually invoke change on corners checkbox to read value.
	document.querySelector('#rounded-corners').dispatchEvent(new Event('change'));

	// Next manually set the pattern select to 1, and trigger the change event.
	document.querySelector('.widget-patterns select').value = '1';
	document.querySelector('.widget-patterns select').dispatchEvent(new Event('change'));

	// Next manually set the font select to 1, and trigger the change event.
	document.querySelector('.widget-fonts select').value = '1';
	document.querySelector('.widget-fonts select').dispatchEvent(new Event('change'));

}


// ------------------------
// NOTE ABOUT THIS FUNCTION
// ------------------------
// It seems really dumb to be creating all those event handlers inside this function.
// I did it that way originally because I can't create these elements
// until I know which resolution and which color palette we're using.
//
// But since we replay the entire history stack every time we run renderer.render(),
// these click handlers were bound repeatedly, leading to a cascade of duplicate events.
//
// For now, I have fixed this by wrapping each addEventListener() with a check
// to ensure we don't bind multiple times. Still, there must be a better way.
// ------------------------

// Set the screen resolution, and the color palette, either from user-defined selections, or from data from a loaded file.
function set_resolution_palette(res_id, pal_id, starting_new) {
	if (starting_new === undefined) {
		const starting_new = false;
	}

	// Get the details of the user's chosen resolution
	const user_resolution = resolutions.filter(elem => elem.slug == res_id)[0];

	// Set emulated screen resolution in CSS variable
	root.style.setProperty(`--screen-width`, user_resolution.width);
	root.style.setProperty(`--screen-height`, user_resolution.height);
	screen_width = user_resolution.width;
	screen_height = user_resolution.height;

	// Atari medium has double the horizontal pixels, but same same number of vertical pixels as Atari low,
	// so the pixels in medium become more like vertical rectangles.
	if (user_resolution.slug == 'atari_st_medium') {
		scale_horiz = 2;
		scale_vert = 4;
		root.style.setProperty(`--horizontal-scale`, scale_horiz);
		root.style.setProperty(`--vertical-scale`, scale_vert);
	}
	else if (user_resolution.slug == 'atari_st_high') {
		scale_horiz = 2;
		scale_vert = 2;
		root.style.setProperty(`--horizontal-scale`, scale_horiz);
		root.style.setProperty(`--vertical-scale`, scale_vert);
	}


	// Set up virtual canvas
	if (virtual_canvas.data.length < 1) {
		virtual_canvas.init_data(screen_width, screen_height);
	}

	// Calculate display width/height
	display_width = screen_width * scale_horiz;
	display_height = screen_height * scale_vert;

	// Calculate buffer around the display
	buffer_horiz = buffer_size * scale_horiz;
	buffer_vert = buffer_size * scale_vert;

	// Get a reference to the chosen color palette
	const user_colors = user_resolution.palettes[pal_id].colors;

	// IMPORTANT: Use the spread operator so that we COPY these values.
	// This will help us avoid modifying the original master resolution object.
	virtual_canvas.set_palette(user_colors);
	virtual_canvas.set_color(0);

	// Set up colors widget
	const widget = document.querySelector('.widget-colors .palette-wrapper');

	// First, empty any existing buttons
	widget.replaceChildren();

	// Now, add new buttons
	const current_palette = virtual_canvas.get_palette();
	for (let i=0; i<current_palette.length; i++) {
		let color_array = current_palette[i];
		let color_rgb = atari_to_rgb(color_array);
		let color_str = `rgb(${color_rgb[0]}, ${color_rgb[1]}, ${color_rgb[2]})`;

		// Set color values in CSS variables
		root.style.setProperty(`--palette-color-${i}`, color_str);

		widget.insertAdjacentHTML('beforeend', `
			<button type="button" class="palette-button palette-color-${i}" value="${i}">${i}</button>
		`);
	}

	// If we are starting a new document, then add this command to the history stack.
	// If we're loading from a saved file, or replaying history, ignore this part.
	if (starting_new == true) {
		let sys_palette_flag = 1;
		if (pal_id == 2) { sys_palette_flag = 2; }

		// Add the resolution and color palette selection to our history stack.
		history.add({
			action: 'set_resolution',
			params: {
				resolution: user_resolution.id,
				sys_palette_flag: sys_palette_flag, // default ST palette. 0=no change, 1=Atari default, 2=IGS default palette
				palette_id: pal_id, // This is my JoshDraw palette ID. 0=Atari default, 2=IGS default, 3=Dawnbringer
			}
		});
	}

	// Click handlers for color palette buttons
	document.querySelectorAll('.widget-colors .palette-button').forEach((elem)=> {

		// These outer .hasAttribute() checks ensure we don't re-bind this event
		// when we render or replay the history (which can cascade).
		if (!elem.hasAttribute('hasClickHandler')) {
			elem.addEventListener('click', function(event) {
				if (this.value !== null) {
					// Keep track of whether we actually changed the color,
					// or just clicked the same palette square again.
					let color_change_flag = false;
					if (virtual_canvas.get_color() !== parseInt(this.value)) {
						color_change_flag = true;
					}

					// Once a tool has been chosen, let's removing pulsing circle.
					document.querySelector('.pulse-container').classList.remove('color-unset');

					virtual_canvas.set_color(parseInt(this.value));

					// Toggle the active class on the buttons
					document.querySelectorAll('.widget-colors .palette-button').forEach((button)=> {
						button.classList.remove('active');
					});
					this.classList.add('active');

					// In the past, I recorded a `set_color` command here,
					// but that is no longer necessary since this attribute
					// is now recorded on each shape when it is drawn.

					set_color(virtual_canvas.get_color(), context);

				} // end if
			}); // end click handler
			elem.setAttribute('hasClickHandler', 'true');
		}

		// These outer .hasAttribute() checks ensure we don't re-bind this event
		// when we render or replay the history (which can cascade).
		if (!elem.hasAttribute('hasDblClickHandler')) {
			elem.addEventListener('dblclick', function(event) {
				// Configure the color picker so the existing color is pre-set.
				const color_atari = virtual_canvas.get_palette_color(parseInt(this.value));
				document.querySelector('#picker-red').value = color_atari[0];
				document.querySelector('#picker-green').value = color_atari[1];
				document.querySelector('#picker-blue').value = color_atari[2];
				document.querySelector('#picker-red').dispatchEvent(new Event('input'));

				// Display the modal
				document.querySelector('.modal-wrapper').classList.remove('hidden');
				document.querySelector('.widget-color-picker').classList.remove('hidden');
			}); // end click handler
			elem.setAttribute('hasDblClickHandler', 'true');
		}

	});

	// Click handler for Move dialog cancel button
	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	const move_dialog_cancel = document.querySelector('.widget-move-art .cancel');
	if (!move_dialog_cancel.hasAttribute('hasClickHandler')) {
		move_dialog_cancel.addEventListener('click', function(event) {
			// Close the modal
			document.querySelector('.modal-wrapper').classList.add('hidden');
			document.querySelector('.widget-move-art').classList.add('hidden');
		});
		move_dialog_cancel.setAttribute('hasClickHandler', 'true');
	}



	// Populate the color picker with all possible Atari colors.	
	const color_picker_inputs = document.querySelector('.widget-color-picker .palette-squares');
	// First, empty any existing buttons
	color_picker_inputs.replaceChildren();
	for (let g=0; g<8; g++) {
		for (let b=0; b<8; b++) {
			for (let r=0; r<8; r++) {
				let pal_rgb = atari_to_rgb([r,g,b]);
				color_picker_inputs.insertAdjacentHTML('beforeend', `<div class="palette-square" style="background: rgb(${pal_rgb[0]}, ${pal_rgb[1]}, ${pal_rgb[2]})" data-r="${r}" data-g="${g}" data-b="${b}"></div>`);
			}
		}
	}

	// Click handlers for the 512 tiny color palette squares. Clicking one will update the color picker.
	document.querySelectorAll('.widget-color-picker .palette-squares .palette-square').forEach((elem)=> {
		// These outer .hasAttribute() checks ensure we don't re-bind this event
		// when we render or replay the history (which can cascade).
		if (!elem.hasAttribute('hasClickHandler')) {
			elem.addEventListener('click', function(event) {
				document.querySelector('#picker-red').value = parseInt(this.getAttribute('data-r'));
				document.querySelector('#picker-green').value = parseInt(this.getAttribute('data-g'));
				document.querySelector('#picker-blue').value = parseInt(this.getAttribute('data-b'));
				document.querySelector('#picker-red').dispatchEvent(new Event('input'));
			}); // end click handler
			elem.setAttribute('hasClickHandler', 'true');
		}
	});

	// Click handler for Color Picker cancel button
	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	const color_choose_cancel = document.querySelector('.widget-color-picker .cancel');
	if (!color_choose_cancel.hasAttribute('hasClickHandler')) {
		color_choose_cancel.addEventListener('click', function(event) {
			// Close the modal
			document.querySelector('.modal-wrapper').classList.add('hidden');
			document.querySelector('.widget-color-picker').classList.add('hidden');
		});
		color_choose_cancel.setAttribute('hasClickHandler', 'true');
	}

	// Click handler for use-this-color button
	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	const color_choose_button = document.querySelector('.color-choose');
	if (!color_choose_button.hasAttribute('hasClickHandler')) {
		color_choose_button.addEventListener('click', function(event) {
			const r = parseInt(document.querySelector('#picker-red').value);
			const g = parseInt(document.querySelector('#picker-green').value);
			const b = parseInt(document.querySelector('#picker-blue').value);

			if (current_state !== 'rendering') {
				// Add this action to our history stack.
				history.add({
					action: 'change_color',
					params: {
						index: virtual_canvas.get_color(),
						r: r,
						g: g,
						b: b,
					}
				});
			}

			renderer.render();

			// Close the modal
			document.querySelector('.modal-wrapper').classList.add('hidden');
			document.querySelector('.widget-color-picker').classList.add('hidden');
		});
		color_choose_button.setAttribute('hasClickHandler', 'true');
	}


	let canvas_bg_rgb = virtual_canvas.get_rgb_palette_color(0);

	// Set up the painting canvas
	canvas.width = screen_width;
	canvas.height = screen_height;
	disableSmoothing(context);
	clearCanvas(context, canvas, `rgb(${canvas_bg_rgb[0]}, ${canvas_bg_rgb[1]}, ${canvas_bg_rgb[2]})`);

	// Set up the live drawing canvas (showing in-progress lines as cursor moves)
	liveCanvas.width = screen_width;
	liveCanvas.height = screen_height;
	disableSmoothing(liveContext);
	clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

	// Set up the pattern canvas
	patternCanvas.width = screen_width;
	patternCanvas.height = screen_height;
	disableSmoothing(patternContext);
	clearCanvas(patternContext, patternCanvas, 'rgba(0,0,0,0)');

	// Set up the cursor overlay -- Its dimensions are larger to align with buffer
	cursorCanvas.width = screen_width + (buffer_horiz/scale_horiz*2);
	cursorCanvas.height = screen_height + (buffer_vert/scale_vert*2);
	disableSmoothing(cursorContext);
	clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');


	// Set up the loupe canvas
	loupeCanvas.width = loupe_size;
	loupeCanvas.height = loupe_size;
	disableSmoothing(loupeContext);
	clearCanvas(loupeContext, loupeCanvas, 'rgba(255,255,255,0)');


	// CANVAS EVENT HANDLERS
	// ---------------------

	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	if (!display.hasAttribute('hasClickHandler')) {
		// CANVAS CLICK HANDLER
		display.addEventListener('click', function(event) {
			event.stopPropagation();
			event.preventDefault();
			// Avoid extra click after a drag event
			if (mouse_is_down == true) {
				mouse_is_down = false;
				return false;
			}
			// Otherwise check if this is a valid click.
			if (current_tool !== null && current_tool !== 'draw_point') {
				tool_functions[current_tool].onclick(event);
			}
			return false;
		}, false);
		display.setAttribute('hasClickHandler', 'true');
	}


	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	if (!display.hasAttribute('hasDragHandler')) {
		// CANVAS MOUSEDOWN/MOUSEUP HANDLER - SPECIFICALLY FOR PENCIL
		// Basically we have to watch for mousedown. If mousemove comes next, it's a drag.
		// If not, and we record a mouseup, then treat it like a single click.
		display.addEventListener('mousedown', function(event) {
			if (current_tool !== null && current_tool == 'draw_point') {
				event.stopPropagation();
				event.preventDefault();
				mouse_is_down = true;
			}
			return false;
		}, false);
		display.addEventListener('mouseup', function(event) {
			if (current_tool !== null && current_tool == 'draw_point') {
				event.stopPropagation();
				event.preventDefault();
				if (mouse_is_dragging == true) {
					tool_functions[current_tool].ondragend(event);
				}
				else if (mouse_is_dragging == false) {
					tool_functions[current_tool].onclick(event);
				}
			}
			// mouse_is_down = false;
			mouse_is_dragging = false;
			return false;
		}, false);

		display.setAttribute('hasDragHandler', 'true');
	}



	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	if (!display.hasAttribute('hasRightClickHandler')) {
		// CANVAS RIGHT-CLICK HANDLER
		display.addEventListener('contextmenu', function(event) {
			event.stopPropagation();
			event.preventDefault();
			if (current_tool !== null) {
				tool_functions[current_tool].onrightclick(event);
			}
			return false;
		}, false);
		display.setAttribute('hasRightClickHandler', 'true');
	}


	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	if (!display.hasAttribute('hasMouseMoveHandler')) {
		// CANVAS MOUSEMOVE HANDLER
		// Using a throttle function to keep the app snappier, especially with the blitting.
		display.addEventListener('mousemove', throttleFunction(() => {
			if (current_tool !== 'rendering') {
				const [px, py] = translate_to_screen(event.layerX, event.layerY);

				if (px <= screen_width && py <= screen_height) {
					if (current_tool !== null) {
						tool_functions[current_tool].mousemove(event);
					}
					if (current_tool !== null && current_tool == 'draw_point') {
						if (mouse_is_down == true) {
							mouse_is_dragging = true;
							tool_functions[current_tool].ondrag(event);
						}
					}
				}
				else {
					update_status(null,null);
				}
			}
			return false;
		}, 33), false);
		display.setAttribute('hasMouseMoveHandler', 'true');
	}

	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	if (!display.hasAttribute('hasMouseOutHandler')) {
		// CANVAS MOUSEOUT HANDLER
		display.addEventListener('mouseout', function(event) {
			update_status(null,null);
			return false;
		}, false);
		display.setAttribute('hasMouseOutHandler', 'true');
	}



	// These outer .hasAttribute() checks ensure we don't re-bind this event
	// when we render or replay the history (which can cascade).
	const save_button = document.querySelector('.files-save-json');
	if (!save_button.hasAttribute('hasClickHandler')) {
		// Click handler for save button
		save_button.addEventListener('click', function(event) {
			event.preventDefault();
			history.save('illustration.json');
			return false;
		}, false);
		save_button.setAttribute('hasClickHandler', 'true');
	}



	const export_ig_button = document.querySelector('.files-export-ig');
	if (!export_ig_button.hasAttribute('hasClickHandler')) {
		// Click handler for IG export button
		export_ig_button.addEventListener('click', function(event) {
			event.preventDefault();
			history.export_ig('illustration.ig');
			return false;
		}, false);
		export_ig_button.setAttribute('hasClickHandler', 'true');
	}

	const export_png_button = document.querySelector('.files-export-png');
	if (!export_png_button.hasAttribute('hasClickHandler')) {
		// Click handler for PNG export button
		export_png_button.addEventListener('click', function(event) {
			event.preventDefault();
			history.export_png('illustration.png');
			return false;
		}, false);
		export_png_button.setAttribute('hasClickHandler', 'true');
	}



}


// Keydown handler for Cmd/Ctrl-Z (undo) and Shift-Cmd/Ctrl-Z (redo)
window.addEventListener('keydown', function(event) {
	// REDO
	if ((event.key === 'Z' || event.key === 'z') && (event.ctrlKey || event.metaKey) && event.shiftKey) {
		event.preventDefault();
		event.stopImmediatePropagation();
		history.redo();
		renderer.render();
	}
	// UNDO
	else if ((event.key === 'Z' || event.key === 'z') && (event.ctrlKey || event.metaKey)) {
		event.preventDefault();
		event.stopImmediatePropagation();
		history.undo();
		renderer.render();
	}
	// MOVE (since we're intercepting all keydowns)
	else if ((event.key === 'M' || event.key === 'm') && (event.ctrlKey || event.metaKey) && event.shiftKey) {
		event.preventDefault();
		event.stopImmediatePropagation();
		history.move();
	}
	// // RELOAD (since we're intercepting all keydowns)
	// else if ((event.key === 'R' || event.key === 'r') && (event.ctrlKey || event.metaKey)) {
	// 	window.location.reload();
	// }

	const non_ascii_allowed = [
		'Spacebar',
		'Backspace',
		'ArrowLeft',
		'ArrowRight',
		'ArrowUp',
		'ArrowDown',
		'Enter',
		'Return',
	];

	// We need to pass keydowns to the "write text" function
	if (current_tool !== null && current_tool == 'write_text') {
		// JS no longer supports .keyCode(), so we have to fall back to sniffing out if the key pressed
		// with these goofy tests.
		if (event.key.length == 1 || (event.key.length > 1 && /[^a-zA-Z0-9]/.test(event.key)) || non_ascii_allowed.includes(event.key)) {
			// We need to do this to avoid the normal behavior where hitting the space bar scrolls the webpage.
			event.preventDefault();
			event.stopImmediatePropagation();

			tool_functions[current_tool].keydown(event);
		}
	}
});




const color_picker_inputs = document.querySelectorAll('.widget-color-picker input');
color_picker_inputs.forEach((elem)=> {
	elem.addEventListener('input', function(event) {
		const r = parseInt(document.querySelector('#picker-red').value);
		const g = parseInt(document.querySelector('#picker-green').value);
		const b = parseInt(document.querySelector('#picker-blue').value);

		const color_rgb = atari_to_rgb([r,g,b]);

		document.querySelector('#picker-red ~ .value').textContent = r;
		document.querySelector('#picker-green ~ .value').textContent = g;
		document.querySelector('#picker-blue ~ .value').textContent = b;

		document.querySelector('.color-preview').style.backgroundColor = `rgb(${color_rgb[0]}, ${color_rgb[1]}, ${color_rgb[2]})`;

	});

});


const tools = [
	{ 'name': 'Pencil', 'function': 'draw_point' },
	{ 'name': 'Draw line', 'function': 'draw_line' },
	{ 'name': 'Draw polyline', 'function': 'draw_polyline' },
	{ 'name': 'Draw rectangle', 'function': 'draw_rect' },
	{ 'name': 'Draw polygon', 'function': 'draw_polygon' },
	// { 'name': 'Draw curve', 'function': 'draw_curve' },
	// { 'name': 'Draw slice', 'function': 'draw_slice' },
	{ 'name': 'Draw ellipse/circle', 'function': 'draw_ellipse' },
	{ 'name': 'Grab / blit', 'function': 'blit' },
	{ 'name': 'Write text', 'function': 'write_text' },
];

// Set up tools widget
for (let elem of tools) {
	let widget = document.querySelector('.widget-tools select');
	widget.insertAdjacentHTML('beforeend', `<option value="${elem.function}">${elem.name}</option>`);
}


function clearCanvas(ctx, cvs, fill) {
	ctx.clearRect(0, 0, cvs.width, cvs.height);
	ctx.fillStyle = fill;
	ctx.fillRect(0, 0, cvs.width, cvs.height);
}


// The cursor canvas is now larger, and offset, to align with the buffer around the display
function draw_cursor(sprite_num, px, py) {
	const sprite_w = 16;
	const sprite_h = 16;

	// These values are good for crosshairs, which are odd to allow an empty center pixel.
	// Not sure if they will also be good for all other cursor icons.
	const icon_offset_x = 7;
	const icon_offset_y = 7;

	// NAIVE!!! THIS ROUTINE DOESN'T YET ACCOUNT FOR MULTIPLE ROWS ON THE SPRITE SHEET.
	const sprite_x = sprite_w * sprite_num;
	const sprite_y = 0;

	const dx = px - icon_offset_x + buffer_size;
	const dy = py - icon_offset_y + buffer_size;

	cursorContext.drawImage(icon_sprites, sprite_x, sprite_y, sprite_w, sprite_h, dx, dy, sprite_w, sprite_h);
	// cursorContext.drawImage(icon_sprites, px, py);

}


function update_status(px, py) {
	let dx = '';
	let dy = '';
	if (px !== null && py !== null && px > -1 && py > -1) {
		dx = px.toString();
		dy = py.toString();
	}
	document.querySelector('.status-x .status-value').textContent = dx;
	document.querySelector('.status-y .status-value').textContent = dy;
}

function update_loupe(px=null, py=null) {
	// Keep the loupe updated at the last mouse position when we re-render (e.g. when undoing, etc)
	if (px === null && py === null && last_loupe_x !== null && last_loupe_y !== null) {
		px = last_loupe_x;
		py = last_loupe_y;
	}
	else {
		last_loupe_x = px;
		last_loupe_y = py;
	}

	const loupe_offset = (loupe_size - 1) / 2;
	const loupe_x = px - loupe_offset;
	const loupe_y = py - loupe_offset;

	loupeContext.clearRect(0, 0, loupe_size, loupe_size);

	// Draw the actual painted canvas
	loupeContext.drawImage(
		canvas, // source
		loupe_x, // source x-coord
		loupe_y, // source y-coord
		loupe_size, // source width
		loupe_size, // source height
		0, // destination x-coord
		0, // destination y-coord
		loupe_size, // destination width
		loupe_size // destination height
	);

	// Draw the live-drawing canvas (where in-progress lines are rendered)
	loupeContext.drawImage(
		liveCanvas, // source
		loupe_x, // source x-coord
		loupe_y, // source y-coord
		loupe_size, // source width
		loupe_size, // source height
		0, // destination x-coord
		0, // destination y-coord
		loupe_size, // destination width
		loupe_size // destination height
	);
}



function checkBounds(ctx, px, py) {
	if (px < 0) { px = 0; }
	else if (px > ctx.canvas.width-1) { px = ctx.canvas.width-1; }

	if (py < 0) { py = 0; }
	else if (py > ctx.canvas.height-1) { py = ctx.canvas.height-1; }

	return [px, py];
}


function convert_to_45_deg(start, end) {
	const delta_x = end[0] - start[0];
	const delta_y = end[1] - start[1];
	const dist = Math.sqrt(Math.pow(delta_x,2) + Math.pow(delta_y,2));
	const new_angle = Math.atan2(delta_y, delta_x);
	const shifted_angle = Math.round(new_angle / Math.PI * 4) / 4 * Math.PI;
	return [
		Math.round(start[0]+dist*Math.cos(shifted_angle)),
		Math.round(start[1]+dist*Math.sin(shifted_angle))
	];
}


const history = {
	past: [],
	present: null,
	future: [],
	add: function(action) {
		// Push present state (if there is one) to end of the history.
		if (this.present != null) {
			this.past.push(this.present);
		}
		// Set current action as the present
		this.present = action;
		// Clear the future
		this.future = [];
	},
	undo: function() {
		if (this.past.length > 0) {
			// Take the present state and prepend it to the future stack.
			this.future.unshift(this.present);
			// Remove last item from the past and use it to replace the present.
			this.present = this.past.pop();
		}
	},
	redo: function() {
		if (this.future.length > 0) {
			// Push the present state as the last item of the past.
			this.past.push(this.present);
			// Remove the first item from the future, and use it to replace the present.
			this.present = this.future.shift();
		}
	},
	find: function(action) {
		return this.past.find(d => d.action == action);
	},
	move: function() {
		// Display the modal
		document.querySelector('.modal-wrapper').classList.remove('hidden');
		document.querySelector('.widget-move-art').classList.remove('hidden');

		// Click handler for use-this-color button
		// These outer .hasAttribute() checks ensure we don't re-bind this event
		// when we render or replay the history (which can cascade).
		const apply_move_button = document.querySelector('.apply-move');
		if (!apply_move_button.hasAttribute('hasClickHandler')) {
			apply_move_button.addEventListener('click', function(event) {
				const mx = parseInt(document.querySelector('#picker-x').value);
				const my = parseInt(document.querySelector('#picker-y').value);

				// Close the modal
				document.querySelector('.modal-wrapper').classList.add('hidden');
				document.querySelector('.widget-move-art').classList.add('hidden');

				// Iterate over full command history and change coordinates of every point.
				for (cmd of history.past) {
					if (cmd.params.hasOwnProperty('points')) {
						for (i in cmd.params.points) {
							cmd.params.points[i] = virtual_canvas.translate(cmd.params.points[i], mx, my);
						}
					}
					if (cmd.params.hasOwnProperty('center')) {
						cmd.params.center = virtual_canvas.translate(cmd.params.center, mx, my);
					}
				}
				if (history.present) {
					if (history.present.params.hasOwnProperty('points')) {
						for (i in history.present.params.points) {
							 history.present.params.points[i] = virtual_canvas.translate(history.present.params.points[i], mx, my);
						}
					}
					if (history.present.params.hasOwnProperty('center')) {
						 history.present.params.center = virtual_canvas.translate(history.present.params.center, mx, my);
					}

				}
				for (cmd of history.future) {
					if (cmd.params.hasOwnProperty('points')) {
						for (i in cmd.params.points) {
							cmd.params.points[i] = virtual_canvas.translate(cmd.params.points[i], mx, my);
						}
					}
					if (cmd.params.hasOwnProperty('center')) {
						cmd.params.center = virtual_canvas.translate(cmd.params.center, mx, my);
					}
				}

				// Re-render with transformation applied
				renderer.render();

			});
			apply_move_button.setAttribute('hasClickHandler', 'true');
		}
	},
	load: function(actions) {
		// Remove any objects that don't have actions. This can allow me to include non-action objects in the JSON to use for 'comments'.
		actions = actions.filter(obj => Object.keys(obj).includes('action'));
		// Take all actions from the JSON file and load them into the past.
		this.past = actions;
		// Set the final action as our "present".
		this.present = this.past.pop();
	},
	// Save in JSON format
	save: function(filename) {
		// Combine the past and present to generate a full history object.
		const full_history = this.past.concat([this.present]);
		// Convert command history into a JSON string.
		// Add a line break before each history entry to make it easier to edit in text editors.
		const lines = full_history.map(entry => JSON.stringify(entry));
		let obj_str = `{"version":${JOSHDRAW_FORMAT_VERSION},\n"history":[\n${lines.join(',\n')}\n]}`;
		const a = document.createElement('a');
		const type = filename.split('.').pop();
		a.href = URL.createObjectURL( new Blob([obj_str], { type:`text/${type === 'txt' ? 'plain' : type}` }) );
		a.download = filename;
		a.click();
	},
	// Export in PNG format
	export_png: function(filename) {
		// Create a temporary canvas so we can scale the image up from 320x200 to 1,280x800
		const tempCanvas = document.createElement('canvas');
		const tempContext = tempCanvas.getContext('2d');
		tempCanvas.width = canvas.width * 4;
		tempCanvas.height = canvas.height * 4;

		disableSmoothing(tempContext);

		tempContext.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, tempCanvas.width, tempCanvas.height);

		tempCanvas.toBlob(function(blob) {
			const a = document.createElement('a');
			a.href = URL.createObjectURL(blob);
			a.download = filename;
			a.click();
		});
	},
	// Export in IG format
	export_ig: function(filename) {
		// Combine the past and present to generate a full history object.
		const full_history = this.past.concat([this.present]);

		let cmd_str = '';

		if (full_history[0].action == 'set_resolution') {
			// Get the initial resolution command
			const init = full_history.shift();
			cmd_str += `G#I>0:R>${init.params.resolution},${init.params.sys_palette_flag}:s>5:k>0:T>1,1,1:\r\n`;
			// Manually set the colors, because when switching from medium to low res,
			// the Atari low default does NOT get set automatically.
			if (init.params.sys_palette_flag == 1 || init.params.sys_palette_flag == 2) {
				const res_colors = resolutions[init.params.resolution].palettes[init.params.palette_id].colors
				for (let c=0; c<res_colors.length; c++) {
					let color = res_colors[c];
					cmd_str += `G#S>${c},${color[0]},${color[1]},${color[2]}:\r\n`;
				}
			}
		}
		else {
			cmd_str += 'G#I>0:s>5:k>0:T>1,1,1:\r\n';
		}

		// Variables to track state of colors, patterns, etc, to avoid duplicating the commands.
		let exp_marker_color = null;
		let exp_line_color = null;
		let exp_fill_color = null;
		let exp_text_color = null;
		let exp_pattern = null;
		let exp_border_flag = null;
		let exp_corner_flag = null;
		let exp_drawing_mode = null;
		let exp_text_effect = null;
		let exp_text_size = null;
		let exp_text_rotation = null;
		let exp_text_font = null;
		let corner_x_coords = null;
		let corner_y_coords = null;

		// Check to see if the current command's attributes are
		// different from the current global state. If so, output
		// the IGS commands to set the new attributes.
		const emit_new_attrs = function(cmd) {
			const p = cmd.params;

			if (ACTIONS_DRAWING.includes(cmd.action)) {
				const mode = (p.mode === undefined) ? DEFAULT_DRAWING_MODE : p.mode;
				if (exp_drawing_mode !== mode) {
					cmd_str += `G#M>${mode}:\r\n`;
					exp_drawing_mode = mode;
				}
			}

			if (ACTIONS_FILL.includes(cmd.action)) {
				const pattern = (p.pattern === undefined) ? fill_patterns[DEFAULT_PATTERN_INDEX].slug : p.pattern;
				const border = (p.border_flag === undefined) ? DEFAULT_BORDER_FLAG : p.border_flag;

				if (exp_pattern !== pattern || exp_border_flag !== border) {
					cmd_str += `G#A>${pattern},${border}:\r\n`;
					exp_pattern = pattern;
					exp_border_flag = border;
				}
			}

			if (ACTIONS_FONT.includes(cmd.action)) {
				const font = (p.font === undefined) ? fonts[DEFAULT_FONT_INDEX].point : p.font;
				// these attributes are hard-coded and not user-changeable for now.
				const effect = p.effect || 0;
				const rotation = p.rotation || 0;

				if (exp_text_effect !== effect || exp_text_font !== font || exp_text_rotation !== rotation) {
					cmd_str += `G#E>${effect},${font},${rotation}:\r\n`;
					exp_text_effect = effect;
					exp_text_font = font;
					exp_text_rotation = rotation;
				}
			}
		};

		for (cmd of full_history) {

			// Check if this command's attributes differ from the current global state.
			// If so, output the IGS commands to set the new attributes.
			emit_new_attrs(cmd);

			switch (cmd.action) {
				case 'set_resolution':
					cmd_str += `G#R>${cmd.params.resolution},${cmd.params.sys_palette_flag}:\r\n`;
					break;

				case 'screen_clear':
					cmd_str += `G#s>${cmd.params.type}:\r\n`;
					break;

				case 'change_color':
					cmd_str += `G#S>${cmd.params.index},${cmd.params.r},${cmd.params.g},${cmd.params.b}:\r\n`;
					break;

				case 'draw_point':
					if (exp_marker_color !== cmd.params.color) {
						cmd_str += `G#C>0,${cmd.params.color}:\r\n`;
						exp_marker_color = cmd.params.color;
					}
					for (point of cmd.params.points) {
						cmd_str += `G#P>${point[0]},${point[1]}:\r\n`;
					}
					break;

				case 'draw_line':
					if (exp_line_color !== cmd.params.color) {
						cmd_str += `G#C>1,${cmd.params.color}:\r\n`;
						exp_line_color = cmd.params.color;
					}
					cmd_str += `G#L>${cmd.params.points[0][0]},${cmd.params.points[0][1]},${cmd.params.points[1][0]},${cmd.params.points[1][1]}:\r\n`;
					break;

				case 'draw_polyline':
					if (exp_line_color !== cmd.params.color) {
						cmd_str += `G#C>1,${cmd.params.color}:\r\n`;
						exp_line_color = cmd.params.color;
					}

					// When users draw polylines with more than 128 points, revert to using
					// the L and D commands since there is no numerical limit on those.
					if (cmd.params.points.length > 127) {
						// THIS CODE IS COMPATIBLE WITH OLD IGS VERSIONS (DRAW LINE + DRAW TOs)
						// Draw first segment using DRAW LINE
						cmd_str += `G#L>${cmd.params.points[0][0]},${cmd.params.points[0][1]},${cmd.params.points[1][0]},${cmd.params.points[1][1]}:\r\n`;
						// Draw remaining segments using DRAW TO
						for (let p=1; p<cmd.params.points.length; p++) {
							cmd_str += `G#D>${cmd.params.points[p][0]},${cmd.params.points[p][1]}:\r\n`;
						}
					}
					else {
						// THIS CODE REQUIRES IGS 2.19 OR GREATER (SINGLE POLY LINE)
						// First parameter of POLYLINE cmd is the number of points.
						cmd_str += `G#z>${cmd.params.points.length}`;
						for (let p=0; p<cmd.params.points.length; p++) {
							cmd_str += `,${cmd.params.points[p][0]},${cmd.params.points[p][1]}`;
							// If we're at the last command, then use the terminator and line breaks
							if (p == cmd.params.points.length - 1) {
								cmd_str += `:\r\n`;
							}
						}
					}
					break;

				case 'draw_rect':
					if (exp_fill_color !== cmd.params.color) {
						cmd_str += `G#C>2,${cmd.params.color}:\r\n`;
						exp_fill_color = cmd.params.color;
					}
					// SORT THE CORNER COORDINATES.
					// We need to ensure that the upper left corner's coordinates come first and the lower right coords come second.
					// This is a good practice because JoshDraw lets users extend the rectangle in any direction from the origin click,
					// whereas the IGS manual specifies upper left should come first. This may not be an issue with the Box command,
					// but I have seen it result in bugs with the Blit/Grab command.
					corner_x_coords = [cmd.params.points[0][0], cmd.params.points[1][0]].sort((a, b) => a - b);
					corner_y_coords = [cmd.params.points[0][1], cmd.params.points[1][1]].sort((a, b) => a - b);

					// Fifth parameter of IGS' BOX command is for rounded corners.
					cmd_str += `G#B>${corner_x_coords[0]},${corner_y_coords[0]},${corner_x_coords[1]},${corner_y_coords[1]},${cmd.params.corner_flag}:\r\n`;

					// Prevent these values from being repeated in future loop iterations.
					corner_x_coords = null;
					corner_y_coords = null;
					break;

				case 'draw_polygon':
					if (exp_fill_color !== cmd.params.color) {
						cmd_str += `G#C>2,${cmd.params.color}:\r\n`;
						exp_fill_color = cmd.params.color;
					}
					// First parameter of POLYFILL cmd is the number of points.
					cmd_str += `G#f>${cmd.params.points.length}`;
					for (let p=0; p<cmd.params.points.length; p++) {
						cmd_str += `,${cmd.params.points[p][0]},${cmd.params.points[p][1]}`;
						// If we're at the last command, then use the terminator and line breaks
						if (p == cmd.params.points.length - 1) {
							cmd_str += `:\r\n`;
						}
					}
					break;

				// JoshDraw stores circles as ellipses with equal radii.
				// But to optimize for IG, we'll use the circle command when needed.
				case 'draw_ellipse':
					// JoshDraw does not bother with IG's [H]ollow command.
					// Instead, users must explicitly set outlines and fills
					// which will be exported using the [A]ttribute command.
					// Those do NOT need to be handled within this case.
					// They are handled in the `change_pattern` case.

					// For reference, a hollow circle needs:
					// 1. Set G#A>0,1,1:  (handled by `change_pattern`)
					// 2. Set fill color (the fill will be empty, but border picks up the fill color)

					if (exp_fill_color !== cmd.params.color) {
						cmd_str += `G#C>2,${cmd.params.color}:\r\n`;
						exp_fill_color = cmd.params.color;
					}

					// Handle circles [O]
					if (cmd.params.x_radius == cmd.params.y_radius) {
						cmd_str += `G#O>${cmd.params.center[0]},${cmd.params.center[1]},${cmd.params.x_radius}:\r\n`;
					}
					// Handle ellipses [Q]
					else {
						cmd_str += `G#Q>${cmd.params.center[0]},${cmd.params.center[1]},${cmd.params.x_radius},${cmd.params.y_radius}:\r\n`;
					}
					break;

				// JoshDraw stores pie slices as elliptical pie slices with equal radii.
				// But to optimize for IG, we'll use the V pie slice command when needed.
				case 'draw_slice':
					if (exp_fill_color !== cmd.params.color) {
						cmd_str += `G#C>2,${cmd.params.color}:\r\n`;
						exp_fill_color = cmd.params.color;
					}

					// Handle circular pie slices [V]
					if (cmd.params.x_radius == cmd.params.y_radius) {
						cmd_str += `G#V>${cmd.params.center[0]},${cmd.params.center[1]},${cmd.params.x_radius},${cmd.params.beg_ang},${cmd.params.end_ang}:\r\n`;
					}
					// Handle elliptical pie slices [Y]
					else {
						cmd_str += `G#Y>${cmd.params.center[0]},${cmd.params.center[1]},${cmd.params.x_radius},${cmd.params.y_radius},${cmd.params.beg_ang},${cmd.params.end_ang}:\r\n`;
					}
					break;

				// Now supports all 5 types of blits.
				case 'blit':
					// All blit types except 2 have source coordinates.
					if (cmd.params.type != 2) {
						// SORT THE CORNER COORDINATES.
						// We need to ensure that the upper left corner's coordinates come first and the lower right coords come second.
						// This is a good practice because JoshDraw lets users extend the rectangle in any direction from the origin click,
						// whereas the IGS manual specifies upper left should come first. This may not be an issue with the Box command,
						// but I have seen it result in bugs with the Blit/Grab command.
						corner_x_coords = [cmd.params.source_points[0][0], cmd.params.source_points[1][0]].sort((a, b) => a - b);
						corner_y_coords = [cmd.params.source_points[0][1], cmd.params.source_points[1][1]].sort((a, b) => a - b);

						cmd_str += `G#G>${cmd.params.type},${cmd.params.mode},${corner_x_coords[0]},${corner_y_coords[0]},${corner_x_coords[1]},${corner_y_coords[1]}`;
					}
					else {
						cmd_str += `G#G>${cmd.params.type},${cmd.params.mode}`;
					}

					// All blit types except 1 have destination coordinates.
					if (cmd.params.type != 1) {
						cmd_str += `,${cmd.params.dest_points[0][0]},${cmd.params.dest_points[0][1]}`;
					}
					cmd_str += `:\r\n`;

					// Prevent these values from being repeated in future loop iterations.
					corner_x_coords = null;
					corner_y_coords = null;

					break;

				case 'write_text':
					// Don't export this command if there's no text.
					if (cmd.params.text && cmd.params.text.toString().trim() !== '') {
						if (exp_text_color !== cmd.params.color) {
							cmd_str += `G#C>3,${cmd.params.color}:\r\n`;
							exp_text_color = cmd.params.color;
						}

						// Maximum allowed line length is 128 chars, but I'm not checking for that right now.

						// Just to be safe, we need to make sure the string does NOT contain an @ symbol,
						// since IGS uses @ as the command terminator here. We probably should alert the
						// user to this fact, or maybe completely disallow the typing of "@".
						const sanitized_text = cmd.params.text.replace('@', ' ');

						cmd_str += `G#W>${cmd.params.points[0][0]},${cmd.params.points[0][1]},${sanitized_text}@\r\n`;
					}
					break;

				// Export unsupported commands, so they aren't lost by translation.
				case 'other_igs_cmd':
					cmd_str += `G#${cmd.cmd}>${cmd.param_str}:\r\n`;
					break;
			}
		}

		// OPTIMIZATIONS


		// REPEATED COMMANDS
		// Need to remove instances where attributes (like color, or text effects) are changed repeatedly
		// with no actual commands in between. This happens a lot as people experiment with colors, etc.


		// POINTS

		// Let's search for groups of two consecutive Point commands and combine them onto a single line.
		cmd_str = cmd_str.replace(
			/G#P>(\d+,\d+):\r\nG#P>(\d+,\d+):\r\n/g,
			'G#P>$1:P>$2:\r\n'
		)
		// Now let's search for groups of three lines with two consecutive Point commands and combine them onto a single line.
		cmd_str = cmd_str.replace(
			/G#P>(\d+,\d+):P>(\d+,\d+):\r\nG#P>(\d+,\d+):P>(\d+,\d+):\r\nG#P>(\d+,\d+):P>(\d+,\d+):\r\n/g,
			'G#P>$1:P>$2:P>$3:P>$4:P>$5:P>$6:\r\n'
		)
		// Finally let's search for groups of two lines with two consecutive Point commands and combine them onto a single line.
		cmd_str = cmd_str.replace(
			/G#P>(\d+,\d+):P>(\d+,\d+):\r\nG#P>(\d+,\d+):P>(\d+,\d+):\r\n/g,
			'G#P>$1:P>$2:P>$3:P>$4:\r\n'
		)

		// LINES

		// Let's search for groups of four consecutive Line commands and combine them onto a single line.
		cmd_str = cmd_str.replace(
			/G#L>(\d+,\d+,\d+,\d+):\r\nG#L>(\d+,\d+,\d+,\d+):\r\n/g,
			'G#L>$1:L>$2:\r\n'
		)

		// Finally let's search for groups of two lines with two consecutive Line commands and combine them onto a single line.
		cmd_str = cmd_str.replace(
			/G#L>(\d+,\d+,\d+,\d+):L>(\d+,\d+,\d+,\d+):\r\nG#L>(\d+,\d+,\d+,\d+):L>(\d+,\d+,\d+,\d+):\r\n/g,
			'G#L>$1:L>$2:L>$3:L>$4:\r\n'
		)

		// BOXES

		// Let's search for groups of two consecutive Box commands and combine them onto a single line.
		cmd_str = cmd_str.replace(
			/G#B>(\d+,\d+,\d+,\d+,\d+):\r\nG#B>(\d+,\d+,\d+,\d+,\d+):\r\n/g,
			'G#B>$1:B>$2:\r\n'
		)
		// Now let's search for groups of three lines with two consecutive Box commands and combine them onto a single line.
		cmd_str = cmd_str.replace(
			/G#B>(\d+,\d+,\d+,\d+,\d+):B>(\d+,\d+,\d+,\d+,\d+):\r\nG#B>(\d+,\d+,\d+,\d+,\d+):B>(\d+,\d+,\d+,\d+,\d+):\r\nG#B>(\d+,\d+,\d+,\d+,\d+):B>(\d+,\d+,\d+,\d+,\d+):\r\n/g,
			'G#B>$1:B>$2:B>$3:B>$4:B>$5:B>$6:\r\n'
		)
		// Finally let's search for groups of two lines with two consecutive Box commands and combine them onto a single line.
		cmd_str = cmd_str.replace(
			/G#B>(\d+,\d+,\d+,\d+,\d+):B>(\d+,\d+,\d+,\d+,\d+):\r\nG#B>(\d+,\d+,\d+,\d+,\d+):B>(\d+,\d+,\d+,\d+,\d+):\r\n/g,
			'G#B>$1:B>$2:B>$3:B>$4:\r\n'
		)



		const a = document.createElement('a');
		const type = filename.split('.').pop();
		a.href = URL.createObjectURL( new Blob([cmd_str], { type:`text/${type === 'txt' ? 'plain' : type}` }) );
		a.download = filename;
		a.click();
	}

}




const renderer = {
	cls: function() {
		virtual_canvas.reset_data();
	},
	render: function() {
		debug('!!! RENDER() BEGIN');
		debug(`   - history.past.length: ${history.past.length}`);

		// Set state as rendering
		current_state = 'rendering';

		// Remember the user's current attribute selections.
		// After rendering, we need to restore these as the global attributes.
		const user_pattern = current_pattern;
		const user_border_flag = border_flag;
		const user_corner_flag = corner_flag;
		const user_drawing_mode = current_drawing_mode;
		const user_font = current_font;
		const user_color = virtual_canvas.get_color();

		// Iterate over command history
		for (let i=0; i<history.past.length; i++) {
			const cmd = history.past[i];

			if (cmd.action == 'other_igs_cmd') {
				debug(`   - skipping IG cmd ${cmd.cmd}, which is unsupported`);
			}
			else {
				debug(`   - ${cmd.action}`);
				renderer[cmd.action](cmd.params);
			}

			if (i == 0 && cmd.action == 'set_resolution') {
				this.cls();
			}
		}

		// End with current command -- if it's not an unsupported command.
		if (history.present.action == 'other_igs_cmd') {
			debug(`   - skipping IG cmd ${history.present.action.cmd}, which is unsupported`);
		}
		else {
			debug(`   - ${history.present.action}`);
			renderer[history.present.action](history.present.params);
		}

		// We're only going to do this once at the end of the render.
		virtual_canvas.draw(context);

		// Make sure loupe is refreshed, so it doesn't go blank after undo/redo, etc.
		update_loupe();

		// Reset state
		current_state = 'start';

		// Restore the user's attribute selections -- or restore JD's
		// defaults if this render was invoked by loading a JSON file.
		current_pattern = user_pattern || fill_patterns[DEFAULT_PATTERN_INDEX];
		border_flag = (user_border_flag === null) ? DEFAULT_BORDER_FLAG : user_border_flag;
		corner_flag = (user_corner_flag === null) ? DEFAULT_CORNER_FLAG : user_corner_flag;
		current_drawing_mode = (user_drawing_mode === null) ? DEFAULT_DRAWING_MODE : user_drawing_mode;
		current_font = user_font || fonts[DEFAULT_FONT_INDEX];

		// Update the widgets with the current global attributes.
		// Does NOT dispatch events or invoke change handlers.
		document.querySelector('.widget-patterns select').value = current_pattern.id;
		document.querySelector('#fill-border').checked = border_flag;
		document.querySelector('#rounded-corners').checked = corner_flag;
		document.querySelector('.widget-drawing-mode select').value = current_drawing_mode;
		document.querySelector('.widget-fonts select').value = current_font.id;

		if (user_color !== null && virtual_canvas.get_color() !== user_color) {
			this.set_color({ color: user_color });
		}

		// Make sure the user's last-selected tool doesn't get unselected just because they canceled.
		if (last_user_selected_tool !== null && last_user_selected_tool !== current_tool) {
			renderer.update_tool(last_user_selected_tool);
		}

		debug('!!! RENDER() END');
	},
	update_tool: function(tool_name) {
		document.querySelector('.widget-tools select').value = tool_name;
		document.querySelector('.widget-tools select').dispatchEvent(new Event('change'));
	},
	// IGS has 5 different screen-clearing types (VT52, VDI, etc). For now I won't distinguish, I'll just clear it all.
	screen_clear: function(params) {
		virtual_canvas.reset_data();
	},
	set_resolution: function(params) {
		let resolution_slug = resolutions[params.resolution].slug;
		set_resolution_palette(resolution_slug, params.palette_id, starting_new=false);
	},
	set_color: function(params) {
		// Manually trigger a click on the color we're choosing so it will be selected in the interface
		document.querySelectorAll('.widget-colors .palette-button')[params.color].dispatchEvent(new Event('click'));
		// // This is probably unnecessary since this gets set in the click handler.
		// set_color(params.color, context, 1);
	},
	change_color: function(params) {
		change_palette_color(context, params.index, [params.r, params.g, params.b]);
	},
	check_color: function(c) {
		if (virtual_canvas.color != c) {
			this.set_color({color: c});
		}
	},
	// Apply a shape's fill pattern, border flag and drawing mode before it
	// is drawn. Unlike check_color, these write the globals directly instead
	// of going through the widgets.
	check_attributes: function(action, params) {
		if (ACTIONS_FILL.includes(action)) {
			const pattern = fill_patterns.find(d => d.slug == params.pattern);
			current_pattern = pattern || fill_patterns[DEFAULT_PATTERN_INDEX];
			border_flag = (params.border_flag === undefined) ? DEFAULT_BORDER_FLAG : params.border_flag;
		}
		if (ACTIONS_CORNERS.includes(action)) {
			corner_flag = (params.corner_flag === undefined) ? DEFAULT_CORNER_FLAG : params.corner_flag;
		}
		current_drawing_mode = (params.mode === undefined) ? DEFAULT_DRAWING_MODE : params.mode;
	},
	change_drawing_mode: function(params) {
		// Manually trigger a click on the drawing mode we're choosing so it will be selected in the interface
		document.querySelector('.widget-drawing-mode select').value = params.mode;
		document.querySelector('.widget-drawing-mode select').dispatchEvent(new Event('change'));
	},
	change_pattern: function(params) {
		// Manually trigger a click on the pattern we're choosing so it will be selected in the interface
		document.querySelector('.widget-patterns select').value = fill_patterns.find(d => d.slug == params.pattern).id;
		document.querySelector('.widget-patterns select').dispatchEvent(new Event('change'));

		document.querySelector('#fill-border').checked = Boolean(params.border_flag);
		document.querySelector('#fill-border').dispatchEvent(new Event('change'));

		// // Set global current_pattern to new value.
		// current_pattern = fill_patterns.find(d => d.slug == params.pattern);

		// // Set global border_flag to new value.
		// border_flag = params.border_flag;
	},
	draw_point: function(params) {
		this.update_tool('draw_point');
		this.check_color(params.color);
		this.check_attributes('draw_point', params);

		// Draw the point
		for (point of params.points) {
			// Use set_pixel() directly rather than fill_pixel().
			// Polymarkers don't need to respect fill patterns.
			set_pixel('virtual', point[0], point[1]);
		}
	},
	draw_line: function(params) {
		this.update_tool('draw_line');
		this.check_color(params.color);
		this.check_attributes('draw_line', params);

		// Draw the line
		draw_line('virtual', params.points[0][0], params.points[0][1], params.points[1][0], params.points[1][1]);
	},
	draw_polyline: function(params) {
		this.update_tool('draw_polyline');
		this.check_color(params.color);
		this.check_attributes('draw_polyline', params);

		draw_polyline('virtual', params.points);
	},
	draw_rect: function(params) {
		this.update_tool('draw_rect');
		this.check_color(params.color);
		this.check_attributes('draw_rect', params);

		// Draw rounded corners, if corner_flag is set
		if (corner_flag) {
			// Draw the rectangle with fill
			fill_roundrect('virtual', params.points);
			// Draw the edges of the rectangle atop the fill, if border_flag is true
			if (border_flag) {
				draw_roundrect('virtual', params.points);
			}
		}
		// Otherwise, draw normal rect
		else {
			// Draw the rectangle with fill
			fill_rect('virtual', params.points);
			// Draw the edges of the rectangle atop the fill, if border_flag is true
			if (border_flag) {
				draw_rect('virtual', params.points);
			}
		}
	},

	// HANDLE ARC AND ELLIPTICAL ARC TOGETHER
	// There's no reason to clutter the interface with a separate tool for each.
	// JoshDraw will record arcs in its history as elliptical arcs with equal radii.
	// But when drawing, we'll differentiate.
	// If the radii are equal, then we'll draw it using arc-specific functions;
	// if not, we'll use elliptical-arc-specific functions.
	draw_curve: function(params) {
		// NOT IMPLEMENTED IN THE UI YET.
		// this.update_tool('draw_curve');
		this.check_color(params.color);
		this.check_attributes('draw_curve', params);

		// If the radii are equal, treat this as an arc not an elliptical arc.
		if (params.x_radius == params.y_radius) {
			// Draw the curve
			draw_arc('virtual', params.center[0], params.center[1], params.x_radius, params.beg_ang, params.end_ang);
		}
		else {
			// Draw the curve
			draw_ellarc('virtual', params.center[0], params.center[1], params.x_radius, params.y_radius, params.beg_ang, params.end_ang);
		}
	},


	// HANDLE PIE SLICE AND ELLIPTICAL PIE SLICE TOGETHER
	// There's no reason to clutter the interface with a separate tool for each.
	// JoshDraw will record pie slices in its history as elliptical pie slices with equal radii.
	// But when drawing, we'll differentiate.
	// If the radii are equal, then we'll draw it using pieslice-specific functions;
	// if not, we'll use elliptical-pieslice-specific functions.
	draw_slice: function(params) {
		// NOT IMPLEMENTED IN THE UI YET.
		// this.update_tool('draw_slice');
		this.check_color(params.color);
		this.check_attributes('draw_slice', params);

		// If the radii are equal, treat this as a circular pie slice not an elliptical pie slice.
		if (params.x_radius == params.y_radius) {
			// Draw the slice with fill
			fill_pieslice('virtual', params.center[0], params.center[1], params.x_radius, params.beg_ang, params.end_ang);
			console.log(' + fill_pieslice');

			// Draw the edges of the slice atop the fill, if border_flag is true
			if (border_flag) {
				draw_pieslice('virtual', params.center[0], params.center[1], params.x_radius, params.beg_ang, params.end_ang);
				console.log(' + draw_pieslice');
			}
		}
		else {
			// Draw the slice with fill
			fill_ellpie('virtual', params.center[0], params.center[1], params.x_radius, params.y_radius, params.beg_ang, params.end_ang);
			console.log(' + fill_ellpie');

			// Draw the edges of the slice atop the fill, if border_flag is true
			if (border_flag) {
				draw_ellpie('virtual', params.center[0], params.center[1], params.x_radius, params.y_radius, params.beg_ang, params.end_ang);
				console.log(' + draw_ellpie');
			}
		}
	},


	// HANDLE CIRCLE AND ELLIPSE TOGETHER
	// There's no reason to clutter the interface with a separate tool for each.
	// JoshDraw will record circles in its history as ellipses with equal radii.
	// But when drawing, we'll differentiate.
	// If the radii are equal, then we'll draw it using circle-specific functions;
	// if not, we'll use ellipse-specific functions.
	draw_ellipse: function(params) {
		this.update_tool('draw_ellipse');
		this.check_color(params.color);
		this.check_attributes('draw_ellipse', params);

		// If the radii are equal, treat this as a circle not an ellipse.
		if (params.x_radius == params.y_radius) {
			// Draw the circle with fill
			fill_circle('virtual', params.center[0], params.center[1], params.x_radius);

			// Draw the edges of the circle atop the fill, if border_flag is true
			if (border_flag) {
				draw_circle('virtual', params.center[0], params.center[1], params.x_radius);
			}
		}
		else {
			// Draw the ellipse with fill
			fill_ellipse('virtual', params.center[0], params.center[1], params.x_radius, params.y_radius);

			// Draw the edges of the ellipse atop the fill, if border_flag is true
			if (border_flag) {
				draw_ellipse('virtual', params.center[0], params.center[1], params.x_radius, params.y_radius);
			}
		}
	},


	draw_polygon: function(params) {
		this.update_tool('draw_polygon');
		this.check_color(params.color);
		this.check_attributes('draw_polygon', params);

		// Fill the polygon
		fill_poly('virtual', params.points);

		// Draw the edges of the polygon, if border_flag is true
		if (border_flag) {
			// Iterate over all points and draw segments between them
			if (params.points.length > 1) {
				for (let i=0; i<params.points.length; i++) {
					let j=i+1;
					if (i == params.points.length-1) { j=0; }
					draw_line(
						'virtual',
						params.points[i][0],
						params.points[i][1],
						params.points[j][0],
						params.points[j][1]
					);
				}
			}
		}
	},
	blit: function(params) {
		this.update_tool('blit');

		let source_points = [];

		// Blit type 2 uses whatever the last Type 1 coordinates were.
		// So if you blit a small rect to mem with Type 1, then use Type 2,
		// it will blit only that small rect back to screen.
		if (params.type == 2) {
			source_points = virtual_canvas.get_last_blit();
		}
		// Otherwise, use the provided `source_points` parameter
		else {
			// Force source point coordinates to be arranged top left to bottom right.
			const source_x0 = Math.min(params.source_points[0][0], params.source_points[1][0]);
			const source_x1 = Math.max(params.source_points[0][0], params.source_points[1][0]);

			const source_y0 = Math.min(params.source_points[0][1], params.source_points[1][1]);
			const source_y1 = Math.max(params.source_points[0][1], params.source_points[1][1]);

			source_points = [
				[source_x0, source_y0],
				[source_x1, source_y1],
			];
		}


		// G> 0, 3, 0,0,100,100,100,50:   scr -> scr        sx1,sy1,sx2,sy2,dx1,dy1
		// G> 1, 3, 0,0,100,100:          scr -> mem        sx1,sy1,sx2,sy2
		// G> 2, 3, 200,50:               mem -> scr        dx1,dy1
		// G> 3, 3, 50,50,75,75,150,100:  piece mem -> scr  sx1,sy1,sx2,sy2,dx1,dy1
		// G> 4, 3, 50,50,75,75,150,100:  mem -> mem        sx1,sy1,sx2,sy2,dx1,dy1

		// Depending on the blit type, we need to read a piece
		// (or ALL) of screen or memory into the buffer.
		switch(params.type) {
			case 0:
				// Read from screen to buffer
				blit_read('virtual', source_points);
				break;
			case 1:
				// Read from screen to buffer
				blit_read('virtual', source_points);
				// IGS explicitly tracks the G> type 1 params, to recall for type 2.
				virtual_canvas.save_blit(source_points);
				break;
			case 2:
				// Read entire memory to buffer
				blit_read('memory', source_points);
				break;
			case 3:
				// Read piece of memory to buffer
				blit_read('memory', source_points);
				break;
			case 4:
				// Read piece of memory to buffer
				blit_read('memory', source_points);
				break;
		}

		// Now that the buffer is populated, get its dimensions.
		buffer_points = [
			[0, 0],
			[virtual_canvas.buffer_width-1, virtual_canvas.buffer_height-1]
		];

		// Depending on the blit type, we need to write the buffer
		// to the screen or memory.
		switch(params.type) {
			case 0:
				// Write buffer to screen
				blit_write('virtual', buffer_points, params.dest_points, params.mode);
				break;
			case 1:
				// Write buffer to memory
				// IGS internally writes this blit to the same coords in memory as the source screen coords.
				blit_write('memory', buffer_points, source_points, params.mode);
				break;
			case 2:
				// Write buffer to screen
				blit_write('virtual', buffer_points, params.dest_points, params.mode);
				break;
			case 3:
				// Write buffer to screen
				blit_write('virtual', buffer_points, params.dest_points, params.mode);
				break;
			case 4:
				// Write buffer to memory
				blit_write('memory', buffer_points, params.dest_points, params.mode);
				break;
		}


	},


	change_font: function(params) {
		// Manually trigger a click on the pattern we're choosing so it will be selected in the interface
		document.querySelector('.widget-fonts select').value = fonts.find(d => d.point == params.font).id;
		document.querySelector('.widget-fonts select').dispatchEvent(new Event('change'));
		// TK TK TK: effects and rotation
	},
	// Change the font, using the attribute set on this write_text command.
	check_font: function(point_size) {
		const wanted = fonts.find(d => d.point == point_size);
		current_font = wanted || fonts[DEFAULT_FONT_INDEX];
	},
	write_text: function(params) {
		this.update_tool('write_text');
		this.check_color(params.color);
		this.check_attributes('write_text', params);
		this.check_font(params.font);

		// Put text on the screen
		write_text_vdi('virtual', params.text, params.points);
	}
}


const tool_functions = {
	draw_point: {
		points: [],
		init: function() {},
		onclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Add this action to our history stack.
			history.add({
				action: 'draw_point',
				params: {
					color: virtual_canvas.get_color(),
					points: [
						[px, py]
					],
					...get_attrs('draw_point')
				}
			});

			// Redraw everything
			renderer.render();

			// Reset state and variables
			current_state = 'start';
		},
		// ondblclick: function(event) {
		// },
		onrightclick: function(event) {
			// Clear live-drawing canvas
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			// Redraw everything
			renderer.render();

			// Reset state and variables
			current_state = 'start';
		},
		mousemove: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;

			let [px, py] = translate_to_screen(sx, sy);

			// Clear live-drawing and cursor canvases
			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			draw_cursor(0, px, py);
			update_loupe(px, py);
			update_status(px, py);
		},
		ondrag: function(event) {
			if (current_state == 'start' || current_state == null) {
				current_state = 'drawing';
			}

			// -----------------------------------------------------
			// !!!!! AT SOME POINT THIS NEEDS TO BE REFACTORED !!!!!
			// -----------------------------------------------------
			// It's nuts to store all of these as individual points.
			// If a user drags the pencil, we need treat it like a polyline
			// which at least is a little more manageable, size-wise.

			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			let new_pixels = [[px, py]];
			if (tool_functions.draw_point.points.length > 0) {
				let origin = tool_functions.draw_point.points.at(-1);
				// I'm using ST VDI `abline` to compute the pixels between two coords.
				// However, abline automatically reorders endpoints to left-to-right.
				// In this case we need to restore the original order, otherwise
				// the wrong coordinates will be used to connect the pixels.
				new_pixels = abline(origin[0], origin[1], px, py);
				// If the origin is NOT the first coordinate of the returned points,
				// then we need to reverse the array.
				if (!arraysEqual(origin, new_pixels[0])) {
					new_pixels = new_pixels.slice().reverse();
				}
				// Next, remove the first pixel of new_pixels, since it repeats the origin.
				new_pixels.shift();
			}

			for (pixel of new_pixels) {
				tool_functions.draw_point.points.push(pixel);
			}

			// Clear live-drawing and cursor canvases
			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			// Draw the temporary points
			set_color(virtual_canvas.get_color(), liveContext, 1);
			for (point of tool_functions.draw_point.points) {
				// Use set_pixel() directly rather than fill_pixel().
				// Polymarkers don't need to respect fill patterns.
				set_pixel(liveContext, point[0], point[1]);
			}

			draw_cursor(0, px, py);
			update_loupe(px, py);
			update_status(px, py);

		},
		ondragend: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			tool_functions.draw_point.points.push([px, py]);

			// Remove duplicate points from the array
			tool_functions.draw_point.points = Array.from(new Set(tool_functions.draw_point.points.map(JSON.stringify)), JSON.parse);

			// MAY WANT TO CONSIDER ALGORITHM TO CONVERT THESE POINTS INTO LINES/POLYLINES WHERE POSSIBLE

			// Add this action to our history stack.
			history.add({
				action: 'draw_point',
				params: {
					color: virtual_canvas.get_color(),
					points: tool_functions.draw_point.points,
					...get_attrs('draw_point')
				}
			});

			// Redraw everything
			renderer.render();

			// Reset state and variables
			origin_x = null;
			origin_y = null;
			tool_functions.draw_point.points = [];
			current_state = 'start';
		},

	},

	draw_line: {
		init: function() {},
		onclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Start state means first click
			if (current_state == 'start') {
				current_state = 'drawing';
				origin_x = px;
				origin_y = py;
			}

			// Drawing state means second click
			else if (current_state == 'drawing') {
				// Check if shift key is being held.
				// If so, restrict line to multiples of 45 degrees.
				if (event.shiftKey) {
					[px, py] = convert_to_45_deg([origin_x, origin_y], [px, py]);
				}

				// Add this action to our history stack.
				history.add({
					action: 'draw_line',
					params: {
						color: virtual_canvas.get_color(),
						points: [
							[origin_x, origin_y],
							[px, py]
						],
						...get_attrs('draw_line')
					}
				});

				// Redraw everything
				renderer.render();

				// Reset state and variables
				origin_x = null;
				origin_y = null;
				current_state = 'start';
			}
		},
		// ondblclick: function(event) {
		// },
		onrightclick: function(event) {
			// Clear live-drawing canvas
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			// Redraw everything
			renderer.render();

			// Reset state and variables
			origin_x = null;
			origin_y = null;
			current_state = 'start';
		},
		mousemove: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);

			// Clear live-drawing and cursor canvases
			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			if (current_state == 'drawing') {
				// Check if shift key is being held.
				// If so, restrict line to multiples of 45 degrees.
				if (event.shiftKey) {
					[px, py] = convert_to_45_deg([origin_x, origin_y], [px, py]);
				}

				// Draw the temporary line
				batch_update.begin(liveContext);
				set_color(virtual_canvas.get_color(), liveContext, 1);
				draw_line(liveContext, origin_x, origin_y, px, py);
				batch_update.end();
			}

			draw_cursor(0, px, py);
			update_loupe(px, py);
			update_status(px, py);
		}
	},

	draw_polyline: {
		points: [],
		init: function() {},
		onclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Start state means first click
			if (current_state == 'start') {
				current_state = 'drawing';
				origin_x = px;
				origin_y = py;
			}

			// Drawing state means second click
			else if (current_state == 'drawing') {
				// Check if shift key is being held.
				// If so, restrict line to multiples of 45 degrees.
				if (event.shiftKey) {
					[px, py] = convert_to_45_deg([origin_x, origin_y], [px, py]);
				}

				// Set the origin and variables
				origin_x = px;
				origin_y = py;
				current_state = 'drawing';
			}
			tool_functions.draw_polyline.points.push([px, py]);
		},
		// ondblclick: function(event) {
		// },
		// When we see a right click, that's the end of this polyline.
		onrightclick: function(event) {
			// Clear live-drawing canvas
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			// Only add this action to our history stack if we have at least three points,
			// otherwise this is a line, not a polyline, and will make errors on an Atari.
			if (tool_functions.draw_polyline.points.length > 2) {
				// Add this action to our history stack.
				history.add({
					action: 'draw_polyline',
					params: {
						color: virtual_canvas.get_color(),
						'points': tool_functions.draw_polyline.points,
						...get_attrs('draw_polyline')
					}
				});
			}

			// Redraw everything
			renderer.render();

			// Reset all variables
			origin_x = null;
			origin_y = null;
			tool_functions.draw_polyline.points = [];
			current_state = 'start';

		},
		mousemove: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);

			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			if (current_state == 'drawing') {
				// Prepare for batch update to the live context
				batch_update.begin(liveContext);
				set_color(virtual_canvas.get_color(), liveContext, 1);

				// Draw previous segments of the polyline
				draw_polyline(liveContext, tool_functions.draw_polyline.points);

				// Check if shift key is being held.
				// If so, restrict line to multiples of 45 degrees.
				if (event.shiftKey) {
					[px, py] = convert_to_45_deg([origin_x, origin_y], [px, py]);
				}

				// Draw the new segment
				draw_line(liveContext, origin_x, origin_y, px, py);
				// End batch update
				batch_update.end();
			}

			draw_cursor(0, px, py);
			update_loupe(px, py);
			update_status(px, py);
		}
	},

	draw_rect: {
		points: [],
		init: function() {},
		onclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Start state means first click
			if (current_state == 'start') {
				current_state = 'drawing';
				// Mark origin of the rect
				origin_x = px;
				origin_y = py;

				// We're not going to add all four points, but just the origin and the extent.
				tool_functions.draw_rect.points.push([px, py]);
			}

			// Drawing state means second click. Time to draw the rect.
			else if (current_state == 'drawing') {
				// Check if shift key is being held.
				// If so, restrict the rectangle to a square shape.
				if (event.shiftKey) {
					let dx = px - origin_x;
					let dy = py - origin_y;

					let size = Math.max(Math.abs(dx), Math.abs(dy));

					px = origin_x + Math.sign(dx || 1) * size;
					py = origin_y + Math.sign(dy || 1) * size;
				}

				// We're not going to add all four points, but just the origin and the extent.
				tool_functions.draw_rect.points.push([px, py]);

				// Reset the cursor layer to get rid of the guide line
				clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
				clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
				draw_cursor(0, px, py);

				// Add this action to our history stack.
				history.add({
					action: 'draw_rect',
					params: {
						color: virtual_canvas.get_color(),
						points: tool_functions.draw_rect.points,
						...get_attrs('draw_rect')
					}
				});

				// Reset all variables
				origin_x = null;
				origin_y = null;
				tool_functions.draw_rect.points = [];
				current_state = 'start';

				// Redraw everything
				renderer.render();
			}
		},
		// ondblclick: function(event) {
		// },
		// When we see a right click, we need to cancel the rectangle.
		onrightclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Reset the cursor layer to get rid of the guide line
			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
			draw_cursor(0, px, py);

			if (current_state == 'drawing') {

				// Reset all variables
				origin_x = null;
				origin_y = null;
				tool_functions.draw_rect.points = [];
			}
			current_state = 'start';
		},
		mousemove: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);

			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			if (current_state == 'drawing') {
				// Prepare for batch update to the live context
				batch_update.begin(liveContext);
				set_color(virtual_canvas.get_color(), liveContext, 1);

				// Check if shift key is being held.
				// If so, restrict the rectangle to a square shape.
				if (event.shiftKey) {
					let dx = px - origin_x;
					let dy = py - origin_y;

					let size = Math.max(Math.abs(dx), Math.abs(dy));

					px = origin_x + Math.sign(dx || 1) * size;
					py = origin_y + Math.sign(dy || 1) * size;
				}

				// Draw the rectangle with fill
				fill_rect(liveContext, [[origin_x, origin_y], [px, py]]);

				// Draw the edges of the rectangle atop the fill, if border_flag is true
				if (border_flag) {
					draw_rect(liveContext, [[origin_x, origin_y], [px, py]]);
				}
				// End batch update
				batch_update.end();
			}
			draw_cursor(0, px, py);
			update_loupe(px, py);
			update_status(px, py);
		}
	},

	draw_curve: {
		// Need to figure out what variables are needed
		center: null,
		radius: null,
		init: function() {},
		onclick: function(event) {
		},
		// ondblclick: function(event) {
		// },
		// When we see a right click, we need to cancel the circle.
		onrightclick: function(event) {
		},
		mousemove: function(event) {
		}
	},

	draw_ellipse: {
		// Need to figure out what variables are needed
		center: null,
		x_radius: null,
		y_radius: null,
		init: function() {},
		onclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Start state means first click
			if (current_state == 'start') {
				current_state = 'drawing';
				// Mark origin of the ellipse
				origin_x = px;
				origin_y = py;

				// Add the center
				tool_functions.draw_ellipse.center = [px, py];
			}

			// Drawing state means second click. Time to draw the ellipse.
			else if (current_state == 'drawing') {
				let x_radius, y_radius;
				// Check if shift key is being held.
				// If so, use circle calculation instead of ellipse.
				if (event.shiftKey) {
					x_radius = get_distance(origin_x, origin_y, px, py);
					y_radius = x_radius;
				}
				else {
					// Find the x and y radii by measuring from origin to this second point.
					[x_radius, y_radius] = get_distance_xy(origin_x, origin_y, px, py);
				}

				// Add the radii
				tool_functions.draw_ellipse.x_radius = x_radius;
				tool_functions.draw_ellipse.y_radius = y_radius;

				// Reset the cursor layer to get rid of the guide line
				clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
				clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
				draw_cursor(0, px, py);

				// Add this action to our history stack.
				history.add({
					action: 'draw_ellipse',
					params: {
						color: virtual_canvas.get_color(),
						center: tool_functions.draw_ellipse.center,
						x_radius: tool_functions.draw_ellipse.x_radius,
						y_radius: tool_functions.draw_ellipse.y_radius,
						...get_attrs('draw_ellipse')
					}
				});

				// Reset all variables
				origin_x = null;
				origin_y = null;
				tool_functions.draw_ellipse.center = null;
				tool_functions.draw_ellipse.x_radius = null;
				tool_functions.draw_ellipse.y_radius = null;
				current_state = 'start';

				// Redraw everything
				renderer.render();
			}
		},
		// ondblclick: function(event) {
		// },
		// When we see a right click, we need to cancel the ellipse.
		onrightclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Reset the cursor layer to get rid of the guide line
			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
			draw_cursor(0, px, py);

			if (current_state == 'drawing') {

				// Reset all variables
				origin_x = null;
				origin_y = null;
				tool_functions.draw_ellipse.center = null;
				tool_functions.draw_ellipse.x_radius = null;
				tool_functions.draw_ellipse.y_radius = null;
			}
			current_state = 'start';
		},
		mousemove: function(event) {
			// Prepare for batch update to the live context
			batch_update.begin(liveContext);

			let circle_mode = false;

			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);

			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			if (current_state == 'drawing') {
				// Draw the edges of the temporary rectangle
				set_color(virtual_canvas.get_color(), liveContext, 1);

				// Check if shift key is being held.
				// If so, use circle instead of ellipse.
				if (event.shiftKey) {
					let radius = get_distance(origin_x, origin_y, px, py);
					fill_circle(liveContext, origin_x, origin_y, radius);
					if (border_flag) {
						draw_circle(liveContext, origin_x, origin_y, radius);
					}
				}
				// If not, use ellipse mode.
				else {
					// Find the x/y radii by measuring from origin to second point.
					let [x_radius, y_radius] = get_distance_xy(origin_x, origin_y, px, py);
					fill_ellipse(liveContext, origin_x, origin_y, x_radius, y_radius);
					if (border_flag) {
						draw_ellipse(liveContext, origin_x, origin_y, x_radius, y_radius);
					}
				}
				// End batch update
				batch_update.end();
			}
			draw_cursor(0, px, py);
			update_loupe(px, py);
			update_status(px, py);
		}
	},

	draw_polygon: {
		points: [],
		init: function() {},
		onclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Start state means first click
			if (current_state == 'start') {
				current_state = 'drawing';
				// Mark origin of the line
				origin_x = px;
				origin_y = py;
				// Mark beginning of entire polygon so we can close it later.
				polygon_start_x = px;
				polygon_start_y = py;
			}

			// Drawing state means second click
			else if (current_state == 'drawing') {
				// Check if shift key is being held.
				// If so, restrict line to multiples of 45 degrees.
				if (event.shiftKey) {
					[px, py] = convert_to_45_deg([origin_x, origin_y], [px, py]);
				}

				// Reset the origin
				origin_x = px;
				origin_y = py;
				current_state = 'drawing';
			}

			tool_functions.draw_polygon.points.push([px, py]);
		},
		// ondblclick: function(event) {
		// },
		// When we see a right click, it's time to close this polygon.
		onrightclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Reset the cursor layer to get rid of the guide line
			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
			draw_cursor(0, px, py);

			if (current_state == 'drawing') {

				// Only add this action to our history stack if we have at least three points,
				// otherwise this is a line, not a polygon, and will make errors on an Atari.
				if (tool_functions.draw_polygon.points.length > 2) {
					// Add this action to our history stack.
					history.add({
						action: 'draw_polygon',
						params: {
							color: virtual_canvas.get_color(),
							'points': tool_functions.draw_polygon.points,
							...get_attrs('draw_polygon')
						}
					});
				}

				// Redraw everything
				renderer.render();

				// Reset all variables
				origin_x = null;
				origin_y = null;
				polygon_start_x = null;
				polygon_start_y = null;
				tool_functions.draw_polygon.points = [];
			}
			current_state = 'start';
		},
		mousemove: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);

			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			if (current_state == 'drawing') {
				// Prepare for batch update to the live context
				batch_update.begin(liveContext);

				// Check if shift key is being held.
				// If so, restrict line to multiples of 45 degrees.
				if (event.shiftKey) {
					[px, py] = convert_to_45_deg([origin_x, origin_y], [px, py]);
				}

				set_color(virtual_canvas.get_color(), liveContext, 1);

				// If we have three points (two previous plus one current)
				// then draw a filled polygon.
				if (tool_functions.draw_polygon.points.length >= 2) {
					fill_poly(liveContext, tool_functions.draw_polygon.points.concat([[px, py]]));
				}
				// If we only have two points, draw a line.
				else {
					// Draw initial points as polyline
					draw_polyline(liveContext, tool_functions.draw_polygon.points.concat([[px, py]]));
				}
				// If we are supposed to show the border, then draw it.
				if (border_flag) {
					draw_polyline(liveContext, tool_functions.draw_polygon.points.concat([[px, py]]));
				}
				// End batch update
				batch_update.end();
			}
			draw_cursor(0, px, py);
			update_loupe(px, py);
			update_status(px, py);
		}
	},

	blit: {
		source_points: [],
		dest_points: [],
		source_width: null,
		source_height: null,
		type: 0, // Screen to screen
		mode: 3, // Replace mode (dest=S)
		init: function() {
			// Display the modal
			document.querySelector('.modal-wrapper').classList.remove('hidden');
			document.querySelector('.widget-blit-picker').classList.remove('hidden');

			// Click handler for use-this-color button
			// These outer .hasAttribute() checks ensure we don't re-bind this event
			// when we render or replay the history (which can cascade).
			const start_blit_button = document.querySelector('.start-blit');

			// Enable the start button
			start_blit_button.disabled = false;

			if (!start_blit_button.hasAttribute('hasClickHandler')) {
				start_blit_button.addEventListener('click', function(event) {

					// Set the mode and type
					const selected_mode = parseInt(document.querySelector('#picker-mode').value);
					const selected_type = parseInt(document.querySelector('#picker-type').value);

					tool_functions.blit.type = selected_type;
					tool_functions.blit.mode = selected_mode;

					// Close the modal
					document.querySelector('.modal-wrapper').classList.add('hidden');
					document.querySelector('.widget-blit-picker').classList.add('hidden');

				});
				start_blit_button.setAttribute('hasClickHandler', 'true');
			}

			// Click handler for Blit cancel button
			// These outer .hasAttribute() checks ensure we don't re-bind this event
			// when we render or replay the history (which can cascade).
			const blit_dialog_cancel = document.querySelector('.widget-blit-picker .cancel');
			if (!blit_dialog_cancel.hasAttribute('hasClickHandler')) {
				blit_dialog_cancel.addEventListener('click', function(event) {
					// Close the modal
					document.querySelector('.modal-wrapper').classList.add('hidden');
					document.querySelector('.widget-color-picker').classList.add('hidden');
				});
				blit_dialog_cancel.setAttribute('hasClickHandler', 'true');
			}



		},
		onclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Start state means first click
			if (current_state == 'start') {
				current_state = 'drawing';
				// Mark origin of the rect
				origin_x = px;
				origin_y = py;

				// origin will be added to source_points after we find extent.
			}

			// Drawing state means second click. Time to draw the rect.
			else if (current_state == 'drawing') {
				current_state = 'moving';

				// Now that we've drawn the bounding rectangle, we need to ensure
				// the source point coordinates are arranged top left to bottom right.
				const source_x0 = Math.min(origin_x, px);
				const source_x1 = Math.max(origin_x, px);
				const source_y0 = Math.min(origin_y, py);
				const source_y1 = Math.max(origin_y, py);

				// Now add origin and extent.
				tool_functions.blit.source_points = [
					[source_x0, source_y0],
					[source_x1, source_y1],
				];
				tool_functions.blit.source_width = px - origin_x;
				tool_functions.blit.source_height = py - origin_y;

				// Copy the blit into the buffer.
				blit_read('virtual', tool_functions.blit.source_points);

				// Reset the cursor layer to get rid of the guide lines
				clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
				clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
				draw_cursor(0, px, py);
			}

			// Moving state means third click. Time to blit the original rect.
			else if (current_state == 'moving') {
				// Check if shift key is being held.
				// If so, restrict movement to multiples of 45 degrees.
				if (event.shiftKey) {
					[px, py] = convert_to_45_deg([origin_x, origin_y], [px, py]);
				}

				// Add destination. Only upper left corner.
				tool_functions.blit.dest_points.push([px, py]);

				// Reset the cursor layer to get rid of the guide lines
				clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
				clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
				draw_cursor(0, px, py);


				// Add this action to our history stack.
				history.add({
					action: 'blit',
					params: {
						'type': tool_functions.blit.type,
						'mode': tool_functions.blit.mode,
						'source_points': tool_functions.blit.source_points,
						'dest_points': tool_functions.blit.dest_points
					}
				});

				// Reset all variables
				origin_x = null;
				origin_y = null;
				// // Once I add the ability to change blit modes and/or types, I will need to reset those values here.
				// tool_functions.blit.type = null;
				// tool_functions.blit.mode = null;
				tool_functions.blit.source_points = [];
				tool_functions.blit.dest_points = [];
				tool_functions.blit.source_width = null;
				tool_functions.blit.source_height = null;

				current_state = 'start';

				// Redraw everything
				renderer.render();
			}
		},
		// ondblclick: function(event) {
		// },
		// When we see a right click, we need to cancel the rectangle.
		onrightclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Reset the cursor layer to get rid of the guide line
			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
			draw_cursor(0, px, py);

			if (current_state == 'drawing' || current_state == 'pasting') {
				// Reset all variables
				origin_x = null;
				origin_y = null;
				// // Once I add the ability to change blit modes and/or types, I will need to reset those values here.
				// tool_functions.blit.type = null;
				// tool_functions.blit.mode = null;
				tool_functions.blit.source_points = [];
				tool_functions.blit.dest_points = [];
				tool_functions.blit.source_width = null;
				tool_functions.blit.source_height = null;
			}
			current_state = 'start';
		},
		mousemove: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);

			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			if (current_state == 'drawing') {
				// Draw the edges of the temporary rectangle

				// In this case (blitting), the user has not selected a fill or stroke color,
				// and the canvas palette might be set to the background color.
				// So we'll use something different, then set it back to be safe.
				const orig_color = virtual_canvas.get_color();
				const temp_color = (virtual_canvas.get_palette().length - 1) - orig_color;

				// Prepare for batch update to the live context
				batch_update.begin(liveContext);

				set_color(temp_color, liveContext, 1);
				// Set XOR to true when drawing these lines. Ensures they will
				// always be visible over the area we are tracing.
				draw_rect(liveContext, [[origin_x, origin_y], [px,py]], true);
				set_color(orig_color, liveContext, 1);

				// End batch update
				batch_update.end();
			}

			if (current_state == 'moving') {
				// Check if shift key is being held.
				// If so, restrict movement to multiples of 45 degrees.
				if (event.shiftKey) {
					[px, py] = convert_to_45_deg([origin_x, origin_y], [px, py]);
				}

				// Prepare for batch update to the live context
				batch_update.begin(liveContext);

				blit_write(liveContext, tool_functions.blit.source_points, [[px, py]], tool_functions.blit.mode);

				// End batch update to the live context
				batch_update.end();
			}

			draw_cursor(0, px, py);
			update_loupe(px, py);
			update_status(px, py);
		}
	},

	write_text: {
		insertion_point: 0,
		points: [],
		text: '',
		last_mouse_pos: [],
		init: function() {},
		finish_text: function(pos) {
			if (pos == undefined) {
				pos = tool_functions.write_text.last_mouse_pos;
			}
			let px = pos[0];
			let py = pos[1];

			// Reset the cursor layer to get rid of the preview text
			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
			draw_cursor(3, px, py);

			// If there is actually text, then add this action to our history stack.
			if (tool_functions.write_text.text && tool_functions.write_text.text.toString().trim() !== '') {
				history.add({
					action: 'write_text',
					params: {
						color: virtual_canvas.get_color(),
						text: tool_functions.write_text.text,
						points: tool_functions.write_text.points,
						...get_attrs('write_text')
					}
				});
			}

			// Reset all variables
			tool_functions.write_text.insertion_point = 0;
			tool_functions.write_text.points = [];
			tool_functions.write_text.text = '';
			tool_functions.write_text.last_mouse_pos = [];
			current_state = 'start';

			// Redraw everything
			renderer.render();
		},
		onclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			tool_functions.write_text.last_mouse_pos = [px, py];

			// Start state means first click
			if (current_state == 'start') {
				current_state = 'drawing';

				// Add the origin for the text
				tool_functions.write_text.points.push([px, py]);

				// Set up the live context for drawing insertion point
				set_color(1, liveContext, 1);
				draw_insertion_point(liveContext, tool_functions.write_text.points, tool_functions.write_text.insertion_point);

			}

			// We'll treat a second click as the end of text entry.
			else if (current_state == 'drawing') {
				tool_functions.write_text.finish_text([px, py]);
			}
		},
		// When we see a right click, we need to cancel the text.
		onrightclick: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);
			[px, py] = checkBounds(context, px, py);

			// Reset the cursor layer to get rid of the guide line
			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');
			draw_cursor(3, px, py);

			if (current_state == 'drawing') {
				// Reset all variables
				tool_functions.write_text.insertion_point = 0;
				tool_functions.write_text.points = [];
				tool_functions.write_text.text = '';
				tool_functions.write_text.last_mouse_pos = [];
			}
			current_state = 'start';
		},
		mousemove: function(event) {
			let sx = event.layerX;
			let sy = event.layerY;
			let [px, py] = translate_to_screen(sx, sy);

			tool_functions.write_text.last_mouse_pos = [px, py];

			clearCanvas(cursorContext, cursorCanvas, 'rgba(0,0,0,0)');

			// In this initial version I'm not supporting moving text around.
			if (current_state == 'drawing') {
			}

			draw_cursor(3, px, py);
			update_loupe(px, py);
			update_status(px, py);
		},
		keydown: function(event) {
			clearCanvas(liveContext, liveCanvas, 'rgba(0,0,0,0)');

			if (event.key == 'Spacebar') {
				tool_functions.write_text.text += ' ';
				if (tool_functions.write_text.insertion_point < tool_functions.write_text.text.length) {
					tool_functions.write_text.insertion_point += 1;
				}
			}
			else if (event.key == 'Return' || event.key == 'Enter') {
				tool_functions.write_text.finish_text();
			}
			else if (event.key == 'Backspace') {
				tool_functions.write_text.text =
					tool_functions.write_text.text.substring(0,tool_functions.write_text.insertion_point-1) +
					tool_functions.write_text.text.substring(tool_functions.write_text.insertion_point, tool_functions.write_text.insertion_point.length)
				;
				if (tool_functions.write_text.insertion_point > 0) {
					tool_functions.write_text.insertion_point -= 1;
				}
			}
			else if (['ArrowLeft', 'ArrowUp'].includes(event.key)) {
				if (tool_functions.write_text.insertion_point > 0) {
					tool_functions.write_text.insertion_point -= 1;
				}
			}
			else if (['ArrowRight', 'ArrowDown'].includes(event.key)) {
				if (tool_functions.write_text.insertion_point < tool_functions.write_text.text.length) {
					tool_functions.write_text.insertion_point += 1;
				}
			}
			else {
				tool_functions.write_text.text =
					tool_functions.write_text.text.substring(0, tool_functions.write_text.insertion_point) +
					event.key +
					tool_functions.write_text.text.substring(tool_functions.write_text.insertion_point)
				;
				if (tool_functions.write_text.insertion_point < tool_functions.write_text.text.length) {
					tool_functions.write_text.insertion_point += 1;
				}
			}

			if (current_state == 'drawing') {
				// Prepare for batch update to the live context
				batch_update.begin(liveContext);

				// Set up the live context
				set_color(virtual_canvas.get_color(), liveContext, 1);
				// Write the temporary letters
				write_text_vdi(liveContext, tool_functions.write_text.text, tool_functions.write_text.points);
				// Set up the live context for drawing insertion point
				set_color(1, liveContext, 1);
				draw_insertion_point(liveContext, tool_functions.write_text.points, tool_functions.write_text.insertion_point);

				// End batch update
				batch_update.end();
			}
		}
	}
}

document.querySelector('.widget-tools select').addEventListener('change', function(event) {
	// Once a tool has been chosen, let's removing pulsing circle.
	document.querySelector('.pulse-container').classList.remove('tool-unset');

	// But if colors remain unset, we need to add a circle to them.
	if (document.querySelectorAll('.widget-colors .palette-button.active').length == 0) {
		document.querySelector('.pulse-container').classList.add('color-unset');
	}

	const new_tool = this.value;
	current_tool = new_tool;

	if (current_state !== 'rendering') {
		last_user_selected_tool = new_tool;
		current_state = 'start';
		tool_functions[current_tool].init();
	}

	if (current_tool !== null) {
		debug(`Event Listener: Tools change\t|\tTool: ${current_tool}\t|\tState: ${current_state}`);
	}

});


// Set up resolutions widget
for (let elem of resolutions) {
	let widget = document.querySelector('.widget-resolutions select');
	widget.insertAdjacentHTML('beforeend', `<option value="${elem.system}_${elem.mode}">${elem.name}</option>`);
}


document.querySelector('#show-overlay').addEventListener('click', function(event) {
	const show_overlay_flag = this.checked;

	if (show_overlay_flag == true || show_overlay_flag == 'true') {
		document.querySelector('#canvas-overlay').classList.remove('hidden');
	}
	else {
		document.querySelector('#canvas-overlay').classList.add('hidden');			
	}
});



function change_palette_color(ctx, current_color_index, new_color_array) {
	const new_color_rgb = atari_to_rgb(new_color_array);

	// Update global palette with new RGB values for this palette position
	virtual_canvas.update_palette(current_color_index, new_color_array);

	const new_color_str = `rgb(${new_color_rgb[0]}, ${new_color_rgb[1]}, ${new_color_rgb[2]})`;

	// Update color values in CSS variables
	root.style.setProperty(`--palette-color-${current_color_index}`, new_color_str);

	// // NOT SURE IF THIS IS STILL NECESSARY
	// ctx.fillStyle = new_color_str;
}


function atari_to_rgb(color_array) {
	return color_array.map(c => c*32);
}


function set_color(color_index, ctx, opacity=1) {
	const color_rgb = virtual_canvas.get_rgb_palette_color(color_index);
	ctx.fillStyle = `rgba(${color_rgb[0]}, ${color_rgb[1]}, ${color_rgb[2]}, ${opacity})`;
}


function get_distance_xy(x1, y1, x2, y2) {
	let dx = Math.abs(x2 - x1);
	let dy = Math.abs(y2 - y1);
	return [dx, dy];
}


function get_distance(x1, y1, x2, y2) {
	let dx = x2 - x1;
	let dy = y2 - y1;
	return Math.round(Math.sqrt((dx * dx) + (dy * dy)));
}

// =========================================
// FUNCTIONS FOR DRAWING GRAPHICS PRIMITIVES
// =========================================
//
// set_pixel and fill_pixel are the lower-level functions
// that actually draw on the HTML canvas.
//
// These graphics functions (draw_circle, etc) are higher-level.
// They pass the provided parameters to the equivalent VDI functions,
// which return necessary points computed for drawing the shape.
// These points are then passed to draw_points(), which
// hands them off to either fill_pixel or set_pixel
// depending on what's needed.


// This is the low-level function which actually draws on the HTML canvas.
function set_pixel(ctx, x, y, idx=null) {
	// Ignore off-canvas pixels.
	if (x < 0 || y < 0 || x >= virtual_canvas.width || y >= virtual_canvas.height) { return; }

	if (idx == null) { idx = virtual_canvas.get_color(); }
	// Set pixel in the virtual Atari canvas
	if (ctx == 'virtual') {
		virtual_canvas.set_pixel(x, y, idx);
	}
	// Set pixel in the Atari blit memory
	else if (ctx == 'memory') {
		virtual_canvas.set_memory_pixel(x, y, idx);
	}
	// Set pixel on an HTML canvas via batch update.
	else if (ctx == batch_update.ctx) {
		batch_update.set_pixel(x, y, idx);
	}
	// Catch-all just in case. Shouldn't get here, though.
	else {
		ctx.fillRect(x, y, 1, 1);
	}

}


// This is a wrapper for set_pixel that checks against the pattern
// to see if this specific pixel should be drawn or left hollow.
// Also checks drawing mode to check if "empty" pattern pixels
// will render as color 0, or as transparent.
function fill_pixel(ctx, x, y) {
	// Ignore off-canvas pixels.
	if (x < 0 || y < 0 || x >= virtual_canvas.width || y >= virtual_canvas.height) { return; }

	let end_idx = current_pattern.array.length;

	// The actual pattern data is only 16x16.
	// These modulos let us check pixels that fall outside that range (e.g. negative, or > 16)
	let px = ((x % end_idx) + end_idx) % end_idx;
	let py = ((y % end_idx) + end_idx) % end_idx;

	if (current_pattern.array[py][px] == 1) {
		set_pixel(ctx, x, y);
	}
	// If this is an "empty" pixel, we won't draw it if in "transparent" mode.
	// But if we're in "replace" mode, we'll render it as color 0.
	else {
		if (current_drawing_mode == 1) {
			set_color(0, ctx, 1);
			set_pixel(ctx, x, y, 0);
			set_color(virtual_canvas.get_color(), ctx, 1);
		}
		else if (current_drawing_mode == 2) {
			// pass
		}
	}
}


// This function receives an array of points and plots them all.
// It supports an xor mode specifically for producing "preview" lines
// while the user is drawing lines, shapes, etc.
function draw_points(ctx, points, xor=false, ignore_patterns=false) {
	for (point of points) {
		if (xor == true) {
			// We need to create a mask to keep only the lowest 2 or 4 bits of the result.
			// This will effectively limit it an unsigned 2-bit or 4-bit integer, which
			// is what we need to get the same result as on the Atari ST.
			// Whether we use a mask for 2 bits or 4 bits depends on screen resolution.

			// Low resolution, 4-bit mask
			let bitmask = 0xF;

			// Medium resolution, 2-bit mask
			if (virtual_canvas.get_palette().length == 4) { bitmask = 0x3; }

			// Apply the bit mask, and get correct index.
			idx = (~ virtual_canvas.get_pixel(point[0], point[1])) & bitmask;
			set_color(idx, ctx);
			// Call set_pixel directly with the needed color value.
			set_pixel(ctx, point[0], point[1], idx);
		}
		// For drawing borders, etc, we need to ignore patterns.
		// So we'll use standard set_pixel, rather than the
		// pattern-aware fill_pixel.
		else if (ignore_patterns == true) {
			set_pixel(ctx, point[0], point[1]);
		}
		// If we're not in xor mode or ignoring patterns, then draw normally.
		// The fill_pixel wrapper accounts for patterns and checks
		// whether a given pixel should be drawn or left hollow.
		else {
			fill_pixel(ctx, point[0], point[1]);
		}
	}
}


function draw_line(ctx, x0, y0, x1, y1, xor=false) {
	let idx = null;
	const out_points = abline(x0, y0, x1, y1);
	// This a line, so set `ignore_patterns` to true
	draw_points(ctx, out_points, xor, true);
}


function draw_rect(ctx, points, xor=false) {
	const x0 = Math.min(points[0][0], points[1][0]);
	const x1 = Math.max(points[0][0], points[1][0]);

	const y0 = Math.min(points[0][1], points[1][1]);
	const y1 = Math.max(points[0][1], points[1][1]);

	draw_line(ctx, x0, y0, x1, y0, xor);
	draw_line(ctx, x1, y0, x1, y1, xor);
	draw_line(ctx, x1, y1, x0, y1, xor);
	draw_line(ctx, x0, y1, x0, y0, xor);
}


function fill_rect(ctx, points, xor=false) {
	const x0 = Math.min(points[0][0], points[1][0]);
	const x1 = Math.max(points[0][0], points[1][0]);

	const y0 = Math.min(points[0][1], points[1][1]);
	const y1 = Math.max(points[0][1], points[1][1]);

	let out_points = [];
	for (let y=y0; y<y1+1; y++) {
		for (let x=x0; x<x1+1; x++) {
			out_points.push([x,y]);
		}
	}
	draw_points(ctx, out_points, xor);
}


function draw_roundrect(ctx, points, xor=false) {
	const x0 = Math.min(points[0][0], points[1][0]);
	const x1 = Math.max(points[0][0], points[1][0]);
	const y0 = Math.min(points[0][1], points[1][1]);
	const y1 = Math.max(points[0][1], points[1][1]);

	const user_resolution = get_res_from_history();

	const out_points = v_rfbox(x0, y0, x1, y1, user_resolution, false);

	// This a line, so set `ignore_patterns` to true
	draw_points(ctx, out_points, xor, true);
}

function fill_roundrect(ctx, points, xor=false) {
	const x0 = Math.min(points[0][0], points[1][0]);
	const x1 = Math.max(points[0][0], points[1][0]);
	const y0 = Math.min(points[0][1], points[1][1]);
	const y1 = Math.max(points[0][1], points[1][1]);

	const user_resolution = get_res_from_history();

	const out_points = v_rfbox(x0, y0, x1, y1, user_resolution, true);

	draw_points(ctx, out_points, xor);
}


function draw_polyline(ctx, points, xor=false) {
	let out_points = pline(points);
	// This a line, so set `ignore_patterns` to true
	draw_points(ctx, out_points, xor, true);
}


function fill_poly(ctx, points, xor=false) {
	const out_points = scanline_fill(points);
	draw_points(ctx, out_points, xor);
}


function draw_arc(ctx, xc, yc, r, beg_ang, end_ang, xor=false) {
	const user_resolution = get_res_from_history();
	// IGS stores beg_ang and end_ang as 0-360, but the ST wants 0-3600.
	// IG217.c shows that Larry multiplies the angles by 10
	// before passing them to the v_* functions.
	const points = v_arc(xc, yc, r, beg_ang*10, end_ang*10, user_resolution, false);
	// This a line, so set `ignore_patterns` to true
	draw_points(ctx, points, xor, true);
}


function draw_pieslice(ctx, xc, yc, r, beg_ang, end_ang, xor=false) {
	const user_resolution = get_res_from_history();
	// IGS stores beg_ang and end_ang as 0-360, but the ST wants 0-3600.
	// IG217.c shows that Larry multiplies the angles by 10
	// before passing them to the v_* functions.
	const points = v_pieslice(xc, yc, r, beg_ang*10, end_ang*10, user_resolution, false);
	console.log(points);
	// This a line, so set `ignore_patterns` to true
	draw_points(ctx, points, xor, true);
}


function fill_pieslice(ctx, xc, yc, r, beg_ang, end_ang, xor=false) {
	const user_resolution = get_res_from_history();
	// IGS stores beg_ang and end_ang as 0-360, but the ST wants 0-3600.
	// IG217.c shows that Larry multiplies the angles by 10
	// before passing them to the v_* functions.
	const points = v_pieslice(xc, yc, r, beg_ang*10, end_ang*10, user_resolution, true);
	console.log(points);
	draw_points(ctx, points, xor);
}


function draw_circle(ctx, xc, yc, r, xor=false) {
	const user_resolution = get_res_from_history();
	const points = v_circle(xc, yc, r, user_resolution, false);
	// This a line, so set `ignore_patterns` to true
	draw_points(ctx, points, xor, true);
}


function fill_circle(ctx, xc, yc, r, xor=false) {
	const user_resolution = get_res_from_history();
	const points = v_circle(xc, yc, r, user_resolution, true);
	draw_points(ctx, points, xor);
}


function draw_ellarc(ctx, xc, yc, xrad, yrad, beg_ang, end_ang, xor=false) {
	// IGS stores beg_ang and end_ang as 0-360, but the ST wants 0-3600.
	// IG217.c shows that Larry multiplies the angles by 10
	// before passing them to the v_* functions.
	const points = v_ellarc(xc, yc, xrad, yrad, beg_ang*10, end_ang*10);
	// This a line, so set `ignore_patterns` to true
	draw_points(ctx, points, xor, true);
}


function draw_ellpie(ctx, xc, yc, xrad, yrad, beg_ang, end_ang, xor=false) {
	// IGS stores beg_ang and end_ang as 0-360, but the ST wants 0-3600.
	// IG217.c shows that Larry multiplies the angles by 10
	// before passing them to the v_* functions.
	const points = v_ellpie(xc, yc, xrad, yrad, beg_ang*10, end_ang*10, false);
	console.log(points);
	// This a line, so set `ignore_patterns` to true
	draw_points(ctx, points, xor, true);
}


function fill_ellpie(ctx, xc, yc, xrad, yrad, beg_ang, end_ang, xor=false) {
	// IGS stores beg_ang and end_ang as 0-360, but the ST wants 0-3600.
	// IG217.c shows that Larry multiplies the angles by 10
	// before passing them to the v_* functions.
	const points = v_ellpie(xc, yc, xrad, yrad, beg_ang*10, end_ang*10, true);
	console.log(points);
	draw_points(ctx, points, xor);
}

function draw_ellipse(ctx, xc, yc, xrad, yrad, xor=false) {
	const user_resolution = get_res_from_history();
	let points;
	// Check for circle vs ellipse
	if (xrad == yrad) {
		points = v_circle(xc, yc, xrad, user_resolution, false);
	}
	else {
		points = v_ellipse(xc, yc, xrad, yrad, false);
	}
	// This a line, so set `ignore_patterns` to true
	draw_points(ctx, points, xor, true);
}


function fill_ellipse(ctx, xc, yc, xrad, yrad, xor=false) {
	const user_resolution = get_res_from_history();
	let points;
	// Check for circle vs ellipse
	if (xrad == yrad) {
		// Set `filled` to true
		points = v_circle(xc, yc, xrad, user_resolution, true);
	}
	else {
		// Set `filled` to true
		points = v_ellipse(xc, yc, xrad, yrad, true);
	}
	draw_points(ctx, points, xor);
}


function draw_insertion_point(ctx, points, ip) {
	// By default text is left-aligned, so X coordinate is good as-is.
	let src_x = points[0][0];
	// By default text is baseline-aligned, so we have to calculate an offset to make sure font baseline is where user clicked.
	let src_y = points[0][1] - (current_font.form_height - current_font.bottom);

	let x_offset = ip * current_font.max_cell_width;

	let height = current_font.form_height;

	let x = src_x + x_offset;
	let y0 = src_y;
	let y1 = src_y + height;

	draw_line(ctx, x, y0, x, y1);
}


function write_text_vdi(ctx, text, points) {
	let cw, ch;
	if (ctx == 'virtual') {
		cw = virtual_canvas.width;
		ch = virtual_canvas.height;
	}
	else {
		cw = ctx.canvas.width;
		ch = ctx.canvas.height;
	}

	// Split the string into an array of ASCII character codes
	let chars = text.split('').map(c => c.charCodeAt(0));

	// By default text is left-aligned, so X coordinate is good as-is.
	let src_x = points[0][0];

	// By default text is baseline-aligned, so we have to calculate an offset to make sure font baseline is where user clicked.
	// 2024-11-05 UPDATE: I began subtracting 1px as a kludge, after I saw that letters were rendering in JoshDraw off by 1px.
	// Maybe a better solution would be to revise each of the "bottom" values in my font defs?
	let src_y = points[0][1] - (current_font.form_height - current_font.bottom - 1);

	// Iterate over each character in the string
	for (let i=0; i<chars.length; i++) {
		// Load the raw character pixel data
		let char = chars[i];
		let char_data = current_font.characters[char];
		// Calculate the offset for this character
		let x_offset = i * current_font.max_cell_width;

		// Iterate over each column in the character data
		for (var y=0; y<char_data.length; y++) {
			// Iterate over each row in this col of the character data
			for (var x=0; x<char_data[y].length; x++) {
				// Only proceed if this pixel is supposed to be drawn.
				if (char_data[y][x] == 1) {
					// Calculate the destination coordinates on the canvas
					let dx = src_x + x_offset + x;
					let dy = src_y + y;
					// Only set the pixel if it's within canvas bounds
					if (dx > -1 && dx < cw && dy > -1 && dy < ch) {
						set_pixel(ctx, dx, dy);
					}
				}
			}
		}
	}
}


// Pre-build lookup tables for color_idx_to_pixel_val() (instead of big if-else trees)
const IDX_TO_PIXEL_16 = [0,15,1,2,4,6,3,5,7,8,9,10,12,14,11,13];
const PIXEL_TO_IDX_16 = [0,2,3,6,4,7,5,8,9,10,11,14,12,15,13,1];
const IDX_TO_PIXEL_4 = [0,3,1,2];
const PIXEL_TO_IDX_4 = [0,2,3,1];

// function color_idx_to_pixel_val(c) {
// 	return virtual_canvas.get_palette().length === 4 ? IDX_TO_PIXEL_4[c] : IDX_TO_PIXEL_16[c];
// }

// function pixel_val_to_color_idx(c) {
// 	return virtual_canvas.get_palette().length === 4 ? PIXEL_TO_IDX_4[c] : PIXEL_TO_IDX_16[c];
// }

// Pre-build the logical operation lookup table once
const LOGICAL_OPS = [
	(S, D) => 0,           // 0
	(S, D) => (S & D),     // 1
	(S, D) => (S & (~D)),  // 2
	(S, D) => (S),         // 3
	(S, D) => ((~S) & D),  // 4
	(S, D) => (D),         // 5
	(S, D) => (S ^ D),     // 6
	(S, D) => (S | D),     // 7
	(S, D) => (~(S | D)),  // 8
	(S, D) => (~(S ^ D)),  // 9
	(S, D) => (~D),        // 10
	(S, D) => (S | (~D)),  // 11
	(S, D) => (~S),        // 12
	(S, D) => ((~S) | D),  // 13
	(S, D) => (~(S & D)),  // 14
	(S, D) => 1,           // 15
];


// Clone the source canvas before writing the blit, so we don't overwrite it in place.
// Breaking this out separately allows to avoid doing it repeatedly on mousemove.
function blit_read(src_ctx, src_pts) {
	// Clone the contents of the screen to buffer before blitting,
	// to avoid modifying the source in place during the blit.
	// (can also clone the blit memory, which I'll need in future)
	virtual_canvas.copy_to_buffer(src_ctx, src_pts);
}


// IGS GRAB COMMAND
// ----------------
//
// G>  0,  3,  0,0,100,100,100,50:    scr to scr         sx1,sy1,sx2,sy2,dx1,dy1
// G>  1,  3,  0,0,100,100:           scr to mem         sx1,sy1,sx2,sy2
// G>  2,  3,  200,50:                mem to scr         dx1,dy1
// G>  3,  3,  50,50,75,75,150,100:   piece mem to scr   sx1,sy1,sx2,sy2,dx1,dy1
// G>  4,  3,  50,50,75,75,150,100:   mem to mem         sx1,sy1,sx2,sy2,dx1,dy1


// The actual blit process -- read each source and destination pixel,
// perform logical operation on them, then write the result to destination context.
// This runs pixel-by-pixel, so it's slow. Could gain some speed by avoiding
// HTML canvas redraws inside the loop, and instead doing a single full redraw
// after the loop is finished. That's probably the way to go, but it will require
// reworking/rethinking ALL of the canvas/drawing functions.
function blit_write(dest_ctx, src_pts, dest_pts, mode) {
	let cw, ch;
	if (dest_ctx == 'virtual') {
		cw = virtual_canvas.width;
		ch = virtual_canvas.height;
	}
	else if (dest_ctx == 'memory') {
		cw = virtual_canvas.memory_width;
		ch = virtual_canvas.memory_height;
	}
	else {
		cw = dest_ctx.canvas.width;
		ch = dest_ctx.canvas.height;
	}

	const source_x0 = src_pts[0][0];
	const source_y0 = src_pts[0][1];
	const source_x1 = src_pts[1][0];
	const source_y1 = src_pts[1][1];
	const dest_x0   = dest_pts[0][0];
	const dest_y0   = dest_pts[0][1];

	const offset_x = dest_x0 - source_x0;
	const offset_y = dest_y0 - source_y0;

	const src_w = virtual_canvas.buffer_width;
	const src_h = virtual_canvas.buffer_height;

	// Hoist all invariants out of the loop
	const op = LOGICAL_OPS[mode];
	if (!op) throw new Error('COULD NOT PARSE MODE.');

	// Low resolution, 4-bit mask: 0xF.
	// Medium resolution, 2-bit mask: 0x3
	const bitmask = virtual_canvas.get_palette().length === 4 ? 0x3 : 0xF;

	// To avoid looking up the palette size on every pixel,
	// let's just look it up now, and pre-pick the correct
	// idx->pixel lookup table for this palette size.
	const is_medium = virtual_canvas.get_palette().length === 4;
	const color_idx_to_pixel_val = is_medium ? IDX_TO_PIXEL_4 : IDX_TO_PIXEL_16;
	const pixel_val_to_color_idx = is_medium ? PIXEL_TO_IDX_4 : PIXEL_TO_IDX_16;

	// Grab direct references to the underlying arrays
	// Again, to avoid looking up repeatedly.
	const buffer = virtual_canvas.buffer;
	const data = virtual_canvas.data;
	const memory = virtual_canvas.memory;
	const is_memory = (dest_ctx === 'memory');
	const is_batch = (batch_update.ctx && dest_ctx === batch_update.ctx);


	// Iterate over all the pixels, skipping any that are outside the destination bounds
	for (let y=0; y<src_h; y++) {
		const dy = y + dest_y0;
		if (dy < 0 || dy >= ch) { continue; }

		// Grab the row arrays once per scanline
		// Grabbing the row instead of each individual pixel saves
		// thousands of set_pixel() function calls.
		const buffer_row = buffer[y];
		const dest_row = is_memory ? memory[dy] : data[dy];

		for (let x=0; x<src_w; x++) {
			const dx = x + dest_x0;
			if (dx < 0 || dx >= cw) { continue; }

			// Get the source and destination pixels.

			// NOTE: I am storing these in virtual_canvas as color indices.
			// But to properly perform logical operations for the blit,
			// I first have to convert the color indices into pixel values.
			// Then, after doing the math, I convert them back.
			//
			// Reference tables here:
			// https://www.atarimagazines.com/v4n12/ControlGEM.php
			// https://bitsavers.computerhistory.org/pdf/atari/ST/Atari_ST_GEM_Programming_1986/GEM_0174.pdf

			const S = color_idx_to_pixel_val[ buffer_row[x] ];
			const D = color_idx_to_pixel_val[ dest_row[dx] ];
			// The result of the logical operation needs to be
			// converted from pixel values back to color indices.
			const new_idx = pixel_val_to_color_idx[
				// Perform the logical operation
				op(S, D) & bitmask
			];

			// Write to destination
			if (is_batch) {
				batch_update.set_pixel(dx, dy, new_idx);
			}
			else if (is_memory) {
				memory[dy][dx] = new_idx;
			}
			else {
				data[dy][dx] = new_idx;
			}

		}
	}
}



